// Voix neuronale de Skadi, calculée sur l'appareil avec Piper : aucun compte,
// aucun coût, et le texte ne quitte pas le navigateur. Les fichiers sont
// téléchargés une seule fois, puis conservés dans le cache « skadi-voix ».
/* global ort, createPiperPhonemize */
const ORT='https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/';
const PHON='https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize';
const MODELES='https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/fr/fr_FR/';
const VOIX={
  siwis:{chemin:'siwis/medium/fr_FR-siwis-medium'},
  jessica:{chemin:'upmc/medium/fr_FR-upmc-medium',sid:0},
  pierre:{chemin:'upmc/medium/fr_FR-upmc-medium',sid:1},
};
importScripts(ORT+'ort.wasm.min.js',PHON+'.js');
ort.env.wasm.wasmPaths=ORT;
// Plusieurs fils d'exécution demandent des en-têtes absents de GitHub Pages.
ort.env.wasm.numThreads=1;

async function fichier(url,suivi){
  const cache=await caches.open('skadi-voix').catch(()=>null);
  const garde=cache&&await cache.match(url);
  if(garde)return garde.arrayBuffer();
  const res=await fetch(url);
  if(!res.ok)throw new Error('Téléchargement de la voix impossible ('+res.status+').');
  const total=Number(res.headers.get('content-length'))||0,morceaux=[];let recu=0;
  const lecteur=res.body.getReader();
  for(;;){
    const {done,value}=await lecteur.read();if(done)break;
    morceaux.push(value);recu+=value.length;if(suivi)suivi(recu,total);
  }
  const blob=new Blob(morceaux);
  if(cache)await cache.put(url,new Response(blob)).catch(()=>{});
  return blob.arrayBuffer();
}

let commun=null,actuelle=null;
function chargerCommun(){
  if(!commun)commun=Promise.all([fichier(PHON+'.wasm'),fichier(PHON+'.data')])
    .then(([w,d])=>({wasm:URL.createObjectURL(new Blob([w],{type:'application/wasm'})),data:URL.createObjectURL(new Blob([d]))}))
    .catch(e=>{commun=null;throw e});
  return commun;
}
async function charger(nom,suivi){
  const v=VOIX[nom],base=MODELES+v.chemin+'.onnx';
  // Jessica et Pierre partagent le même modèle.
  if(actuelle&&actuelle.base===base){actuelle.sid=v.sid;return actuelle}
  const [phon,config,modele]=await Promise.all([chargerCommun(),fichier(base+'.json'),fichier(base,suivi)]);
  if(actuelle)await actuelle.session.release();
  actuelle=null;
  const session=await ort.InferenceSession.create(modele,{executionProviders:['wasm']});
  actuelle={base,sid:v.sid,phon,session,config:JSON.parse(new TextDecoder().decode(config))};
  return actuelle;
}
async function phonemes(v,texte){
  const lignes=[];
  const m=await createPiperPhonemize({
    print:x=>lignes.push(x),printErr:()=>{},
    locateFile:u=>u.endsWith('.wasm')?v.phon.wasm:u.endsWith('.data')?v.phon.data:u,
  });
  m.callMain(['-l',v.config.espeak.voice,'--input',JSON.stringify([{text:texte}]),'--espeak_data','/espeak-ng-data']);
  return lignes.flatMap(x=>JSON.parse(x).phoneme_ids);
}
async function dire(nom,texte){
  const v=await charger(nom),ids=await phonemes(v,texte),k=v.config.inference;
  if(!ids.length)throw new Error('Texte impossible à prononcer.');
  const entrees={
    input:new ort.Tensor('int64',BigInt64Array.from(ids,BigInt),[1,ids.length]),
    input_lengths:new ort.Tensor('int64',BigInt64Array.from([BigInt(ids.length)]),[1]),
    scales:new ort.Tensor('float32',Float32Array.from([k.noise_scale,k.length_scale,k.noise_w]),[3]),
  };
  if(v.config.num_speakers>1)entrees.sid=new ort.Tensor('int64',BigInt64Array.from([BigInt(v.sid||0)]),[1]);
  const sortie=await v.session.run(entrees);
  return {son:new Float32Array(sortie.output.data),taux:v.config.audio.sample_rate};
}
// Une demande à la fois, dans l'ordre d'arrivée.
let file=Promise.resolve();
self.onmessage=({data:{id,voix,texte}})=>{
  file=file.then(async()=>{
    try{
      if(!VOIX[voix])throw new Error('Voix inconnue.');
      if(!texte){await charger(voix,(recu,total)=>self.postMessage({id,recu,total}));self.postMessage({id,pret:true});return}
      const r=await dire(voix,texte);self.postMessage({id,...r},[r.son.buffer]);
    }catch(e){self.postMessage({id,erreur:String(e&&e.message||e)})}
  });
};

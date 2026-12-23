// Reçoit les rappels de Skadi, même quand la page est fermée.
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('push',e=>{
  let texte='Vous avez un rappel.';
  try{texte=e.data.json().texte||texte}catch{/* message vide ou illisible */}
  e.waitUntil(self.registration.showNotification('Skadi',{body:texte,icon:'icon-192.png',lang:'fr',requireInteraction:true}));
});
self.addEventListener('notificationclick',e=>{
  e.notification.close();
  e.waitUntil(self.clients.matchAll({type:'window'}).then(l=>l.length?l[0].focus():self.clients.openWindow('./')));
});

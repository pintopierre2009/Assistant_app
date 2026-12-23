import js from "@eslint/js";
import html from "eslint-plugin-html";
import globals from "globals";

export default [
  { ignores: ["node_modules/**"] },
  js.configs.recommended,
  {
    files: ["**/*.html"],
    plugins: { html },
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "script",
      globals: { ...globals.browser },
    },
    rules: {
      // Le code mort est signalé sans bloquer la CI.
      "no-unused-vars": ["warn", { caughtErrors: "none" }],
      // Les try/catch vides autour de localStorage sont volontaires.
      "no-empty": ["error", { allowEmptyCatch: true }],
    },
  },
  {
    files: ["voix-worker.js", "sw.js"],
    languageOptions: { sourceType: "script", globals: { ...globals.worker, ...globals.serviceworker } },
  },
  {
    files: ["tests/**/*.mjs"],
    languageOptions: { globals: { ...globals.node } },
  },
];

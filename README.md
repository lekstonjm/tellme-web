# TellMe — version web

Le moteur de TellMe en TypeScript, la partie jouable dans le navigateur (PWA), une vue de débogage 3D
et un éditeur de monde. **Jouer : https://lekstonjm.github.io/tellme-web/** (éditeur : `/editor.html`).

Issu du dépôt [tellme-godot](https://github.com/lekstonjm/tellme-godot) (dossier `web/`, historique conservé),
dont le moteur C# reste la référence : les mêmes tests passent des deux côtés, et les deux CLI donnent
la même partie.

```bash
npm install
npm run dev        # le jeu (http://localhost:5173) et l'éditeur (/editor.html)
npm test           # tests du moteur (Vitest)
npm run cli        # jouer en terminal ; --demo, --world monde.json, --play "cmd1;cmd2", --debug
npm run build      # dist/ : PWA hors ligne ; la CI la publie sur GitHub Pages à chaque push sur main
```

## Organisation

| Dossier | Contenu |
|---|---|
| `src/core/` | Le moteur, sans DOM : monde, perception (rayons, lumière, son), navigation, actions, parseurs, narrateurs, LLM, sauvegarde. |
| `src/core/worlds/` | La Maison Verrier et l'atelier de démonstration, construits en code. |
| `src/core/world/worldJson.ts` | Le format JSON d'un monde (celui de l'éditeur), aller-retour sans perte. |
| `src/app/` | La PWA : console à effets, voix et micro (Web Speech), paramètres, sauvegarde IndexedDB. |
| `src/debug/` | Vue de débogage three.js (entités, lumières, rayons, navigation, Veilleur, sons). |
| `src/editor/` | Éditeur de monde three.js. |
| `test/` | Les tests, repris de la version C#. |
| `deploy/` | Pour servir le site soi-même (nginx, tunnel Cloudflare), en plus de GitHub Pages. |

## Clé d'API

La narration par IA est facultative (sans clé : gabarits, et tout marche hors ligne). La clé se saisit dans
les paramètres du jeu ; elle reste dans le stockage du navigateur, sur l'appareil, et n'est envoyée qu'au
fournisseur choisi (Anthropic, Groq, ou Ollama en local avec `OLLAMA_ORIGINS=*`). Jamais dans le dépôt ni
dans le build.

## Éditeur

- Clic : sélectionner ; **W** déplacer, **E** taille, **Q** sélection ; **Suppr** effacer ; **Ctrl+D** dupliquer ; **Ctrl+Z** annuler.
- Déplacer un meuble emporte ce qui est posé dessus ou rangé dedans.
- **Jouer ici** puis un clic au sol : la partie s'ouvre dans un autre onglet, à cet endroit (sans sauvegarde).
- Le monde est gardé sur l'appareil ; **Exporter** donne le fichier JSON (jouable aussi avec `npm run cli -- --world`).
- Les vérifications signalent les références cassées (clé, porte, déclencheur) et un départ impraticable.

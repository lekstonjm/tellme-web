# TellMe sur le Raspberry Pi (tellme.dimbiddle.ovh)

Le site est statique : la CI le construit (artefact `tellme-web`), le Pi le sert avec nginx, et le tunnel
Cloudflare l'expose en HTTPS (indispensable pour le service worker, l'installation et le micro).
Aucun secret côté serveur : la clé d'IA reste dans le navigateur de chaque joueur.

## 1. nginx

```bash
sudo apt install nginx rsync
sudo cp nginx-tellme.conf /etc/nginx/sites-available/tellme
sudo ln -s /etc/nginx/sites-available/tellme /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
```
Il écoute sur `127.0.0.1:8088` (seul le tunnel y accède). Change le port s'il est pris.

## 2. Tunnel Cloudflare

Tunnel géré depuis le tableau de bord (Zero Trust → Networks → Tunnels → ton tunnel → Public Hostname) :
- Subdomain `tellme`, domaine `dimbiddle.ovh`, Service `HTTP` → `localhost:8088`.

Tunnel configuré en fichier (`/etc/cloudflared/config.yml`), ajoute avant la règle finale :
```yaml
ingress:
  - hostname: tellme.dimbiddle.ovh
    service: http://localhost:8088
  # … tes autres routes …
  - service: http_status:404
```
puis `cloudflared tunnel route dns <nom-du-tunnel> tellme.dimbiddle.ovh` et `sudo systemctl restart cloudflared`.

Cloudflare respecte les en-têtes `Cache-Control` de nginx : `sw.js` et les pages sont revalidés, les fichiers
à empreinte sont gardés en cache. Pour réserver le jeu à toi, ajoute une application Cloudflare Access sur
le sous-domaine (facultatif).

## 3. Mise à jour automatique : runner sur le Pi (recommandé)

Le runner GitHub Actions tourne sur le Pi et va lui-même chercher le travail chez GitHub : rien à ouvrir,
pas de secret à gérer. À chaque push sur `main` (ou `web`), la CI construit puis le Pi installe le build.

1. Dépôt → Settings → Actions → Runners → **New self-hosted runner** → Linux, ARM64 (ou ARM en 32 bits).
   Suis les commandes affichées sur le Pi, en ajoutant l'étiquette `pi` :
   ```bash
   ./config.sh --url https://github.com/lekstonjm/tellme-godot --token <jeton affiché> --labels pi --unattended
   sudo ./svc.sh install && sudo ./svc.sh start     # en service, redémarre avec le Pi
   ```
2. Le dossier du site appartient à l'utilisateur du runner : `sudo mkdir -p /var/www/tellme && sudo chown -R $USER /var/www/tellme`.
3. Dépôt → Settings → Secrets and variables → Actions → **Variables** : `PI_RUNNER` = `true`.

Le job ne tourne que sur des push (jamais sur une pull request) : seul ton code s'exécute sur le Pi.

## 3 bis. Mise à jour à la main

```bash
gh auth login            # une fois
./update.sh              # dernier build réussi de main
./update.sh web          # ou d'une autre branche
```
Le script ne retélécharge rien si le build est déjà en place ; on peut le mettre en cron.

Sans `gh` : construire ailleurs (`cd web && npm ci && npm run build`) puis
`rsync -a --delete dist/ pi:/var/www/tellme/`.

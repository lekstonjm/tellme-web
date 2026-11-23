#!/usr/bin/env bash
# Met à jour TellMe sur le Raspberry Pi avec le dernier build réussi de la CI (artefact « tellme-web »).
# Prérequis : gh (GitHub CLI) authentifié sur le Pi (gh auth login), avec accès au dépôt.
# Usage : ./update.sh [branche]      (main par défaut)   — à mettre en cron si on veut : */15 * * * *
set -euo pipefail
REPO="lekstonjm/tellme-godot"
BRANCH="${1:-main}"
TARGET="${TELLME_WWW:-/var/www/tellme}"
STAMP="$TARGET/.run-id"

run=$(gh run list -R "$REPO" -w Web -b "$BRANCH" -s success -L 1 --json databaseId -q '.[0].databaseId')
[ -n "$run" ] || { echo "Aucun build réussi sur $BRANCH."; exit 1; }
[ -f "$STAMP" ] && [ "$(cat "$STAMP")" = "$run" ] && { echo "Déjà à jour (build $run)."; exit 0; }

tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
gh run download "$run" -R "$REPO" -n tellme-web -D "$tmp"
[ -f "$tmp/index.html" ] || { echo "Artefact incomplet."; exit 1; }
echo "$run" > "$tmp/.run-id"
# Les nouveaux fichiers d'abord, puis on retire les anciens : jamais de page à moitié servie.
# sudo seulement si le dossier n'est pas à nous (pour le cron : sudo chown -R $USER /var/www/tellme).
SUDO=""; { mkdir -p "$TARGET" 2>/dev/null && [ -w "$TARGET" ]; } || SUDO="sudo"
$SUDO mkdir -p "$TARGET"
$SUDO rsync -a "$tmp/" "$TARGET/"
$SUDO rsync -a --delete "$tmp/" "$TARGET/"
echo "TellMe mis à jour : build $run ($BRANCH)."

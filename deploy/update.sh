#!/usr/bin/env bash
# Mise à jour à la main de TellMe sur le Pi (sans le runner) : installe le dernier site construit par la CI,
# qui est sur la branche site/<branche> du dépôt. Il faut un accès en lecture au dépôt (clé SSH ou jeton).
# Usage : ./update.sh [branche]      (main par défaut)
set -euo pipefail
REPO="${TELLME_REPO:-git@github.com:lekstonjm/tellme-godot.git}"
BRANCH="${1:-main}"
TARGET="${TELLME_WWW:-/var/www/tellme}"

tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
git clone -q --depth 1 -b "site/$BRANCH" "$REPO" "$tmp"
[ -f "$tmp/index.html" ] || { echo "Site incomplet."; exit 1; }
# sudo seulement si le dossier n'est pas à nous.
SUDO=""; { mkdir -p "$TARGET" 2>/dev/null && [ -w "$TARGET" ]; } || SUDO="sudo"
$SUDO mkdir -p "$TARGET"
# Les nouveaux fichiers d'abord, puis on retire les anciens : jamais de page à moitié servie.
$SUDO rsync -a --exclude .git "$tmp/" "$TARGET/"
$SUDO rsync -a --delete --exclude .git "$tmp/" "$TARGET/"
echo "TellMe mis à jour : $(git -C "$tmp" log -1 --format=%s)"

#!/usr/bin/env bash
# Dragon Tablet server install. Run as root on Ubuntu 24.04 or Debian 12:
#   bash <(curl -fsSL https://dragontablet.com/install.sh)
# This only downloads the current installer from the project's GitHub repository and starts it, so there is one
# installer to read and keep up to date: deploy/linux/install.sh.
set -euo pipefail
url=https://raw.githubusercontent.com/AmateurContendr/character-tablet/campaign-app/deploy/linux/install.sh
file=$(mktemp)
curl -fsSL -o "$file" "$url"
bash "$file"

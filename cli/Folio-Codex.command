#!/bin/sh
cd "$(dirname "$0")" || exit 1
export PATH="$PATH:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/lib/chatgpt/resources"
if ! command -v node >/dev/null; then
  echo "Node.js 22 以降をインストールしてください。"
  read -r unused
  exit 1
fi
exec node ./Folio-Codex.mjs "$@"

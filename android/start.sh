set -eu
cd "$(dirname "$0")"
unset ASTRA_DIR
read -rp "Allow read, write and delete in shared storage/Documents/Astra this session? [y/N] " answer
if [[ "$answer" =~ ^[Yy]$ ]]; then
  test -d "$HOME/storage/shared" || { echo 'Run termux-setup-storage first'; exit 1; }
  export ASTRA_DIR="$HOME/storage/shared/Documents/Astra"
  mkdir -p "$ASTRA_DIR"
fi
read -rs -p "Groq API key (Enter for files only): " GROQ_API_KEY
echo
export GROQ_API_KEY
read -rs -p "Ganesh Raut API key (optional): " ARTHA_API_KEY
echo
export ARTHA_API_KEY
exec node server.mjs

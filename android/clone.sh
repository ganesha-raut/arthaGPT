set -eu
repo="${1:-}"
[[ "$repo" =~ ^[a-zA-Z0-9-]+/[a-zA-Z0-9_][a-zA-Z0-9_.-]+$ ]] || { echo 'Usage: bash clone.sh owner/repo'; exit 1; }
base="$HOME/storage/shared/Documents/Astra"
test -d "$base" && ! test -L "$base" || { echo 'Enable the Astra folder in start.sh first'; exit 1; }
export GIT_TERMINAL_PROMPT=0
git -c credential.helper= -c core.symlinks=false clone --depth 1 --no-recurse-submodules "https://github.com/$repo.git" "$base/${repo#*/}"

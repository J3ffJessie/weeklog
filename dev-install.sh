#!/bin/bash
# Installs this working copy as a second plugin, "Weeklog (dev)", or removes it
# with --remove. It shares its rundowns, drafts and settings with ./bin/weeklog.
# If the new copy does not load, the one before it is put back.
set -euo pipefail
cd "$(dirname "$(realpath "$0")")"

id=io.github.j3ffjessie.weeklog-dev
plugins=$HOME/.config/omarchy/plugins
target=$plugins/$id
previous=$plugins/.$id.previous
shell_config=$HOME/.config/omarchy/shell.json
build=b$(date +%s%N)

say() { echo "weeklog: $*"; }
fail() { echo "weeklog: $*" >&2; exit 1; }
has() { omarchy-shell shell listPlugins | jq -e --arg id "$id" "any(.[]; .id == \$id $1)" >/dev/null; }
running_build() { [[ $(omarchy-shell "$id" status 2>/dev/null | jq -r '.build // empty' 2>/dev/null) == "$1" ]]; }
# Whether the weekly schedule runs this copy, rather than another one.
scheduled() { grep -qsF "ConditionPathExists=$target/" "${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/weeklog.service"; }
# retry <tries> <command...>
retry() { local n=$1 i; shift; for (( i = 0; i < n; i++ )); do "$@" && return 0; sleep 0.1; done; return 1; }

[[ $(omarchy-shell shell ping 2>/dev/null) ]] || fail "omarchy-shell is not running."
[[ ! -e $target || -n $(compgen -G "$target/*/PanelModel.js") ]] || fail "$target belongs to something else."

if [[ ${1:-} == --remove ]]; then
  [[ -e $target ]] || fail "the dev copy is not installed."
  if scheduled; then "$target"/*/bin/weeklog schedule off >/dev/null; say "the weekly schedule is off."; fi
  backup=$(omarchy-plugin-remove "$id" --yes | sed -n 's/.*Backup at: //p')
  [[ $backup != "$plugins/.$id.bak."* ]] || rm -rf "$backup"
  say "dev copy removed. Your rundowns and drafts are kept."
  exit
fi
[[ $# == 0 ]] || fail "usage: ./dev-install.sh [--remove]"

[[ ! -e $previous ]] || fail "an earlier install was interrupted. Look at $previous, then restore or remove it."
lock=${WEEKLOG_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/weeklog}/lock
if [[ -s $lock ]] && kill -0 "$(<"$lock")" 2>/dev/null; then fail "a rundown or draft is being written. Try again when it is done."; fi
omarchy-plugin-validate .
# Judged by its messages: qmllint also exits with 255, silently, for any IPC
# function that returns void, such as those in Omarchy's own clock.
lint=$(qmllint -I "${OMARCHY_PATH:-/usr/share/omarchy}/shell" ./*.qml 2>&1) || true
[[ -z $lint ]] || fail "the panel has errors:"$'\n'"$lint"

# The shell caches QML by path, so each build gets a folder of its own.
stage=$(mktemp -d "$plugins/.$id.XXXXXXXXXX")
swapped=false finished=false
old_build=$(omarchy-shell "$id" status 2>/dev/null | jq -r '.build // empty' 2>/dev/null || true)
undo() {
  rm -rf "$stage"
  [[ $swapped == true && $finished == false ]] || return 0
  set +e
  echo "weeklog: install failed, putting things back." >&2
  if [[ -e $previous ]]; then
    rm -rf "$target"
    mv -T "$previous" "$target"
    omarchy-shell shell rescanPlugins >/dev/null
    retry 100 running_build "$old_build" && echo "weeklog: the previous copy is running again." >&2
  else
    omarchy-plugin-remove "$id" --yes >/dev/null
    rm -rf "$target" "$plugins/.$id.bak."*
  fi
}
trap undo EXIT
mkdir -p "$stage/plugin/$build"
cp -r ./*.qml ./*.js i18n bin helper "$stage/plugin/$build"
jq --arg id "$id" --arg build "$build" \
  '.id = $id | .name = "Weeklog (dev)" | .barWidget.displayName = .name | .entryPoints[] |= $build + "/" + .' \
  manifest.json >"$stage/plugin/manifest.json"
omarchy-plugin-validate "$stage/plugin"
"$stage/plugin/$build/bin/weeklog" help >/dev/null

if ! has 'and .enabled'; then cp -p "$shell_config" "$(mktemp "$shell_config.bak.$(date +%s).XXXXXX")"; fi
swapped=true
[[ ! -e $target ]] || mv -T "$target" "$previous"
mv -T "$stage/plugin" "$target"
rm -rf "$stage"
omarchy-shell shell rescanPlugins >/dev/null
retry 40 has '' || fail "the shell did not find the plugin."
has 'and .enabled' || omarchy-plugin-enable "$id" >/dev/null
# The file watcher reloads once more shortly after a change, so ask twice.
retry 100 running_build "$build" && sleep 0.5 && retry 50 running_build "$build" ||
  fail "the new copy did not load. See: qs log -p \"\$OMARCHY_PATH/shell\" --tail 100"
finished=true
rm -rf "$previous"
# Each build has a folder of its own, so the schedule must follow.
if scheduled; then "$target/$build/bin/weeklog" schedule on >/dev/null; fi
say "dev copy installed. Click the newspaper icon in the bar, or run: omarchy-shell shell toggle $id"

#!/usr/bin/env bash
set -euo pipefail
umask 077

deploy_root=$(realpath -- "${1:?usage: rollback.sh DEPLOY_ROOT RELEASE_DIRECTORY}")
release_dir=$(realpath -e -- "$deploy_root/releases/${2:?Provide a release directory name}")
if [[ $(dirname -- "$release_dir") != "$deploy_root/releases" || ! -f "$release_dir/image" || ! -f "$release_dir/revision" ]]; then
  printf 'Invalid release directory: %s\n' "$release_dir" >&2
  exit 1
fi

source "$release_dir/deploy/common.sh"
exec 9> "$deploy_root/.deploy.lock"
flock --wait 900 9
previous_release=$(realpath -e -- "$deploy_root/current")

if activate_release "$release_dir" && mark_current_release "$release_dir"; then
  printf 'Restored application release %s\n' "$(<"$release_dir/revision")"
  exit 0
fi

printf 'The selected rollback release did not become healthy.\n' >&2
activate_release "$previous_release"
exit 1

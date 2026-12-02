#!/usr/bin/env bash
set -euo pipefail
umask 077

deploy_root=$(realpath -- "${1:?usage: release.sh DEPLOY_ROOT IMAGE REVISION REGISTRY_USER RUN_NUMBER}")
image=${2:?Provide the application image digest}
revision=${3:?Provide the Git commit SHA}
registry_user=${4:?Provide the GHCR user}
run_number=${5:?Provide the workflow run number}
release_dir=$(realpath -- "$(dirname -- "$0")/..")

if [[ $(dirname -- "$release_dir") != "$deploy_root/releases" || ! -f "$deploy_root/.env" ]]; then
  printf 'The release must be under %s/releases and %s/.env must exist.\n' "$deploy_root" "$deploy_root" >&2
  exit 1
fi
if [[ ! $image =~ ^ghcr\.io/[a-z0-9_-]+/[a-z0-9_-]+@sha256:[a-f0-9]{64}$ || ! $revision =~ ^[a-f0-9]{40}$ || ! $run_number =~ ^[1-9][0-9]{0,12}$ ]]; then
  printf 'Expected a GHCR image digest, a full Git commit SHA, and a workflow run number.\n' >&2
  exit 1
fi

source "$release_dir/deploy/common.sh"
exec 9> "$deploy_root/.deploy.lock"
flock --wait 900 9

latest_deployment=0
for activated in "$deploy_root"/releases/*/activated; do
  if [[ -f $activated ]]; then
    number=$(<"$activated")
    if [[ $number =~ ^[1-9][0-9]{0,12}$ ]] && (( number > latest_deployment )); then
      latest_deployment=$number
    fi
  fi
done
if (( run_number < latest_deployment )); then
  printf 'A newer workflow run has already activated a release.\n' >&2
  exit 75
fi

registry_config=$(mktemp -d)
trap 'rm -rf -- "$registry_config"' EXIT
docker --config "$registry_config" login ghcr.io --username "$registry_user" --password-stdin >/dev/null
docker --config "$registry_config" pull "$image"
rm -rf -- "$registry_config"

previous_release=$(readlink -f -- "$deploy_root/current" || true)
printf '%s\n' "$image" > "$release_dir/image"
printf '%s\n' "$revision" > "$release_dir/revision"
compose_for_release "$release_dir" up -d --wait --wait-timeout 120 db
create_database_backup "$release_dir"
compose_for_release "$release_dir" run --rm --no-deps --pull never app npm run migrate

if activate_release "$release_dir" && mark_current_release "$release_dir"; then
  printf '%s\n' "$run_number" > "$release_dir/activated"
  printf 'Activated release %s\n' "$revision"
  exit 0
fi

printf 'Activation failed for release %s\n' "$revision" >&2
compose_for_release "$release_dir" logs --tail 100 app >&2 || true
if [[ -f "$previous_release/image" && -f "$previous_release/revision" ]]; then
  if activate_release "$previous_release"; then
    printf 'Restored prior application release %s\n' "$(<"$previous_release/revision")" >&2
  else
    printf 'Automatic rollback failed. Inspect the service and the latest backup.\n' >&2
  fi
else
  compose_for_release "$release_dir" stop app || true
fi
exit 1

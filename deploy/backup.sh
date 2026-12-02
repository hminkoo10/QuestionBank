#!/usr/bin/env bash
set -euo pipefail
umask 077

deploy_root=$(realpath -- "${1:?usage: backup.sh DEPLOY_ROOT}")
release_dir=$(realpath -e -- "$deploy_root/current")
source "$release_dir/deploy/common.sh"
exec 9> "$deploy_root/.deploy.lock"
flock --wait 900 9
create_database_backup "$release_dir"

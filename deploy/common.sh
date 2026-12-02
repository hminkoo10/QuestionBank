#!/usr/bin/env bash

compose_for_release() {
  local release_dir=$1 image revision
  shift
  image=$(<"$release_dir/image") || return
  revision=$(<"$release_dir/revision") || return
  QB_IMAGE="$image" QB_RELEASE="$revision" docker compose \
    --project-name questionbank --project-directory "$deploy_root" \
    --env-file "$deploy_root/.env" --file "$release_dir/compose.yml" "$@"
}

create_database_backup() (
  set -euo pipefail
  umask 077
  local release_dir=$1 backup_path temporary_backup
  mkdir -p "$deploy_root/backups"
  backup_path="$deploy_root/backups/questionbank-$(date -u +'%Y%m%dT%H%M%SZ')-$$.dump"
  temporary_backup=$(mktemp "$deploy_root/backups/.questionbank.XXXXXXXX")
  trap 'rm -f -- "$temporary_backup"' EXIT
  compose_for_release "$release_dir" exec -T db pg_dump \
    --username=questionbank --dbname=questionbank --format=custom --no-owner > "$temporary_backup"
  test -s "$temporary_backup"
  mv -- "$temporary_backup" "$backup_path"
  printf 'Created database backup %s\n' "$backup_path"
)

activate_release() {
  local release_dir=$1
  compose_for_release "$release_dir" up -d --no-deps --pull never \
    --wait --wait-timeout 120 app
}

mark_current_release() (
  set -euo pipefail
  local release_dir=$1 state_dir
  state_dir=$(mktemp -d "$deploy_root/.release-state.XXXXXXXX")
  trap 'rm -rf -- "$state_dir"' EXIT
  ln -s -- "$release_dir" "$state_dir/current"
  mv -Tf -- "$state_dir/current" "$deploy_root/current"
)

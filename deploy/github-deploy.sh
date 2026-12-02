#!/usr/bin/env bash
set -euo pipefail
umask 077

: "${SSH_HOST:?Set the SSH host}"
: "${SSH_PORT:?Set PRODUCTION_SSH_PORT or use the default port 22}"
: "${SSH_USER:?Set PRODUCTION_SSH_USER in the production GitHub environment}"
: "${SSH_PRIVATE_KEY:?Set PRODUCTION_SSH_PRIVATE_KEY in the production GitHub environment}"
: "${SSH_KNOWN_HOSTS:?Set PRODUCTION_SSH_KNOWN_HOSTS in the production GitHub environment}"
: "${REGISTRY_TOKEN:?The deployment job needs packages: read}"

if [[ ! $SSH_USER =~ ^[A-Za-z_][A-Za-z0-9_-]*$ || ! $SSH_PORT =~ ^[0-9]{1,5}$ \
      || ! $DEPLOY_ROOT =~ ^(/[a-zA-Z0-9_-]+)+$ || ! $GITHUB_ACTOR =~ ^[a-zA-Z0-9_-]+$ \
      || ! $GITHUB_SHA =~ ^[a-f0-9]{40}$ || ! $GITHUB_RUN_ID =~ ^[0-9]+$ \
      || ! $GITHUB_RUN_ATTEMPT =~ ^[0-9]+$ \
      || ! $GITHUB_RUN_NUMBER =~ ^[1-9][0-9]{0,12}$ \
      || ! $RELEASE_IMAGE =~ ^ghcr\.io/[a-z0-9_-]+/[a-z0-9_-]+@sha256:[a-f0-9]{64}$ ]]; then
  printf 'Invalid SSH or release metadata. Check the configured deployment settings.\n' >&2
  exit 1
fi

latest_main=$(GH_TOKEN="$REGISTRY_TOKEN" gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq '.object.sha')
if [[ $latest_main != "$GITHUB_SHA" ]]; then
  printf 'Skipping %s because main has advanced to %s.\n' "$GITHUB_SHA" "$latest_main"
  exit 0
fi

ssh_dir=$(mktemp -d)
trap 'rm -rf -- "$ssh_dir"' EXIT
printf '%s\n' "$SSH_PRIVATE_KEY" > "$ssh_dir/key"
printf '%s\n' "$SSH_KNOWN_HOSTS" > "$ssh_dir/known_hosts"
unset SSH_PRIVATE_KEY SSH_KNOWN_HOSTS
ssh_options=(-p "$SSH_PORT" -i "$ssh_dir/key" -o IdentitiesOnly=yes -o BatchMode=yes \
  -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$ssh_dir/known_hosts" -o ConnectTimeout=15)
server="$SSH_USER@$SSH_HOST"
release_dir="$DEPLOY_ROOT/releases/$GITHUB_SHA-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"

tar -czf - compose.yml deploy/common.sh deploy/release.sh deploy/rollback.sh deploy/backup.sh \
  | ssh "${ssh_options[@]}" "$server" \
    "umask 077; mkdir -p '$DEPLOY_ROOT/releases' && mkdir '$release_dir' && tar -xzf - -C '$release_dir'"
ssh "${ssh_options[@]}" "$server" \
  "bash '$release_dir/deploy/release.sh' '$DEPLOY_ROOT' '$RELEASE_IMAGE' '$GITHUB_SHA' '$GITHUB_ACTOR' '$GITHUB_RUN_NUMBER'" \
  <<< "$REGISTRY_TOKEN" || {
    result=$?
    if (( result == 75 )); then
      exit 0
    fi
    exit "$result"
  }
unset REGISTRY_TOKEN

health=$(curl --silent --show-error --fail --max-time 15 --retry 5 --retry-all-errors --retry-delay 2 \
  https://qbank.milky.kr/api/health)
if ! jq --exit-status --arg revision "$GITHUB_SHA" '.release == $revision' <<< "$health" >/dev/null; then
  printf 'Public health endpoint did not report release %s. Check the proxy and running release.\n' "$GITHUB_SHA" >&2
  exit 1
fi
printf 'Confirmed release %s through qbank.milky.kr.\n' "$GITHUB_SHA"

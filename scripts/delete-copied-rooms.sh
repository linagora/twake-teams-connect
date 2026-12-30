#!/usr/bin/env bash
# Deletes what a bridge copied into an organization's Twake Chat, when the sponsor asks for it at the
# end of the contract (docs/deploy.md, "The end of a contract"): each portal room, with its messages,
# images and files, then the names and the photos of its ghosts. It cannot be undone.
#
# The homeserver tells which rooms these are, by the bridge bot or the ghost that created them: the
# bridge forgets a portal room that closed, while the internal user keeps it with its history. The
# bot's own chats with people stay.
#
# Usage: SYNAPSE_ADMIN_TOKEN=<token> scripts/delete-copied-rooms.sh <homeserver address> [delete]
# SYNAPSE_ADMIN_TOKEN is the access token of a server admin of the organization's Synapse. Without
# "delete", the script counts what it would delete, and deletes nothing. It needs curl and jq.
# BOT_LOCALPART and GHOST_LOCALPART_PREFIX are the bridge's, when it was given others.
set -euo pipefail

homeserver=${1:?Give the address of the organization\'s Synapse}
action=${2:-count}
bot="@${BOT_LOCALPART:-teamsbot}:"
ghost="@${GHOST_LOCALPART_PREFIX:-teams_}"
: "${SYNAPSE_ADMIN_TOKEN:?Give the access token of a server admin of this Synapse}"
case $action in
count | delete) ;;
*)
  echo "Unknown action: $action. Give \"delete\", or nothing to count only." >&2
  exit 2
  ;;
esac

# call <method> <path> [body]: the token goes through a file descriptor, never on a command line.
call() {
  curl --silent --show-error --fail-with-body --max-time 60 --request "$1" \
    --header @<(printf 'Authorization: Bearer %s' "$SYNAPSE_ADMIN_TOKEN") \
    --header 'Content-Type: application/json' ${3:+--data "$3"} \
    "${homeserver%/}/_synapse/admin$2"
}

encode() {
  jq --null-input --raw-output --arg value "$1" '$value | @uri'
}

# list <path> <field of the items> <field of the next page> <filter>: one line for each item kept.
# Bash drops errexit in the substitution that calls it, so that each failure returns by itself.
list() {
  local from=0 page
  while [ -n "$from" ]; do
    page=$(call GET "$1&limit=500&from=$from") || return
    jq --raw-output --arg bot "$bot" --arg ghost "$ghost" ".$2[] | $4" <<<"$page" || return
    from=$(jq --raw-output ".$3 // empty" <<<"$page") || return
  done
}

# From lines that give a room's creator and id, the ids of the portal rooms. Each says in its state
# which Teams chat it shows, where a chat that the bot opened with a person says nothing.
keep_portal_rooms() {
  local creator room state
  while read -r creator room; do
    if [[ $creator = "$bot"* ]]; then
      state=$(call GET "/v1/rooms/$(encode "$room")/state?type=m.bridge") || return
      jq --raw-output --arg room "$room" 'select(any(.state[]; .type == "m.bridge")) | $room' \
        <<<"$state" || return
    else
      echo "$room"
    fi
  done
}

# A run that stopped halfway left a room that still names the media it deleted.
delete_media() {
  local answer
  if ! answer=$(call DELETE "/v1/media/$1") &&
    [ "$(jq --raw-output .errcode <<<"$answer")" != M_NOT_FOUND ]; then
    echo "Synapse did not delete the media $1: $answer" >&2
    return 1
  fi
}

delete_room() {
  local room media id state
  room=$(encode "$1")
  media=$(call GET "/v1/room/$room/media" | jq --raw-output '.local[] | ltrimstr("mxc://")')
  for id in $media; do delete_media "$id"; done
  id=$(call DELETE "/v2/rooms/$room" '{"purge": true}' | jq --raw-output .delete_id)
  while :; do
    state=$(call GET "/v2/rooms/delete_status/$id" | jq --raw-output .status)
    case $state in
    complete) return ;;
    failed)
      echo "Synapse could not delete the room $1: its log tells why." >&2
      return 1
      ;;
    esac
    sleep 1
  done
}

# jq reads the variables of these filters, and the shell none.
# shellcheck disable=SC2016
rooms=$(list '/v1/rooms?order_by=creator' rooms next_batch \
  '(.creator // "") as $creator | select(($creator | startswith($bot)) or ($creator | startswith($ghost))) | "\($creator) \(.room_id)"' |
  keep_portal_rooms)
# shellcheck disable=SC2016
ghosts=$(list "/v2/users?user_id=$(encode "$ghost")" users next_token \
  'select(.name | startswith($ghost)) | .name')
room_count=$(grep --count . <<<"$rooms" || true)
ghost_count=$(grep --count . <<<"$ghosts" || true)
echo "$room_count portal rooms, $ghost_count ghosts"
if [ "$action" = count ]; then exit; fi

for room in $rooms; do
  delete_room "$room"
  echo "room deleted: $room"
done
for user in $ghosts; do
  user=$(encode "$user")
  call PUT "/v2/users/$user" '{"displayname": "", "avatar_url": ""}' >/dev/null
  # Synapse deletes a hundred media at a time, the photos among them.
  deleted=1
  while [ "$deleted" -gt 0 ]; do
    deleted=$(call DELETE "/v1/users/$user/media" | jq .total)
  done
done
echo "$room_count rooms deleted, the names and photos of $ghost_count ghosts erased"

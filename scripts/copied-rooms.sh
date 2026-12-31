#!/usr/bin/env bash
# Hands back or deletes what a bridge copied into an organization's Twake Chat, as the sponsor asks at
# the end of the contract (docs/deploy.md, "The end of a contract").
#
# "export" writes each portal room into a folder of its own: its messages, to read (messages.html) and
# to take over (messages.json), and its images and files. index.html lists the rooms. What was deleted
# is not in it. It deletes nothing.
#
# "delete" deletes each portal room, with its messages, images and files, then the names and the photos
# of the ghosts. It cannot be undone.
#
# The homeserver tells which rooms these are, by the bridge bot or the ghost that created them: the
# bridge forgets a portal room that closed, while the internal user keeps it with its history. The
# bot's own chats with people stay. Only an id that ends with the homeserver's own server name, the
# one of the token's account, is the bridge's: a room that another server created, and an account
# that has another server's name, are left alone.
#
# Usage: SYNAPSE_ADMIN_TOKEN=<token> scripts/copied-rooms.sh <homeserver address>
#          [export <folder to make> | delete]
# SYNAPSE_ADMIN_TOKEN is the access token of a server admin of the organization's Synapse. Without an
# action, the script counts the rooms and the ghosts. It needs curl and jq, and an address that serves
# /_synapse/admin and /_matrix.
# BOT_LOCALPART and GHOST_LOCALPART_PREFIX are the bridge's, when it was given others.
set -euo pipefail

homeserver=${1:?Give the address of the organization\'s Synapse}
action=${2:-count}
folder=${3:-}
page_filter="$(dirname "${BASH_SOURCE[0]}")/copied-room.jq"
bot="@${BOT_LOCALPART:-teamsbot}:"
ghost="@${GHOST_LOCALPART_PREFIX:-teams_}"
: "${SYNAPSE_ADMIN_TOKEN:?Give the access token of a server admin of this Synapse}"
case $action in
count | delete) ;;
export) : "${folder:?Give the folder to make}" ;;
*)
  echo "Unknown action: $action. Give \"export\" or \"delete\", or nothing to count only." >&2
  exit 2
  ;;
esac

# request <path> [curl option]...: the token goes through a file descriptor, never on a command line.
request() {
  local path=$1
  shift
  curl --silent --show-error --fail-with-body \
    --header @<(printf 'Authorization: Bearer %s' "$SYNAPSE_ADMIN_TOKEN") "$@" \
    "${homeserver%/}$path"
}

# call <method> <path> [body]
call() {
  request "/_synapse/admin$2" --max-time 60 --request "$1" \
    --header 'Content-Type: application/json' ${3:+--data "$3"}
}

# The bot is told by its whole id, which ends with the server name of the token's own account.
server=$(request /_matrix/client/v3/account/whoami --max-time 60 |
  jq --raw-output '(.user_id // "") | sub("^@[^:]*:"; "")')
: "${server:?The token has no server name}"
bot=$bot$server

# An id is of this homeserver when what follows its first colon is its server name, the whole of it.
# jq reads the variables of this filter, and the shell none.
# shellcheck disable=SC2016
of_this_homeserver='def domain: sub("^@[^:]*:"; ""); def ghost: startswith($ghost) and domain == $server;'

encode() {
  jq --null-input --raw-output --arg value "$1" '$value | @uri'
}

# list <path> <field of the items> <field of the next page> <filter>: one line for each item kept.
# Bash drops errexit in the substitution that calls it, so that each failure returns by itself.
list() {
  local from=0 page
  while [ -n "$from" ]; do
    page=$(call GET "$1&limit=500&from=$from") || return
    jq --raw-output --arg bot "$bot" --arg ghost "$ghost" --arg server "$server" \
      "$of_this_homeserver .$2[] | $4" <<<"$page" || return
    from=$(jq --raw-output ".$3 // empty" <<<"$page") || return
  done
}

# From lines that give a room's creator and id, the ids of the portal rooms. Each says in its state
# which Teams chat it shows, where a chat that the bot opened with a person says nothing.
keep_portal_rooms() {
  local creator room state
  while read -r creator room; do
    if [ "$creator" = "$bot" ]; then
      state=$(call GET "/v1/rooms/$(encode "$room")/state?type=m.bridge") || return
      jq --raw-output --arg room "$room" 'select(any(.state[]; .type == "m.bridge")) | $room' \
        <<<"$state" || return
    else
      echo "$room"
    fi
  done
}

# download <media> <file>: a media that the homeserver no longer has is told, and does not stop the
# export of the others.
download() {
  local status
  status=$(request "/_matrix/client/v1/media/download/$1" --max-time 600 --output "$2" \
    --write-out '%{http_code}' 2>/dev/null) || true
  case $status in
  200) ;;
  404)
    rm -f "$2"
    echo "file missing on the homeserver: $1" >&2
    ;;
  *)
    echo "Synapse did not give the media $1: status $status" >&2
    return 1
    ;;
  esac
}

# room_folder <room id>: the folder that a room takes in the export. An id may hold anything, so its
# name is made of the letters, digits, underscores and hyphens of the id up to its server name, and a
# name that is empty, or taken already, gets a fixed word or a number.
room_folder() {
  local name=${1#!} candidate n=1
  name=$(printf '%s' "${name%%:*}" | LC_ALL=C tr -c 'A-Za-z0-9_-' _)
  name=${name:0:100}
  candidate=${name:-room}
  while [ -e "$folder/$candidate" ]; do
    n=$((n + 1))
    candidate=${name:-room}-$n
  done
  echo "$folder/$candidate"
}

export_room() {
  local room=$1 into from='' page files media file
  into=$(room_folder "$room")
  mkdir -- "$into"
  while :; do
    page=$(call GET "/v1/rooms/$(encode "$room")/messages?dir=f&limit=500${from:+&from=$(encode "$from")}")
    jq --compact-output '.chunk[]' <<<"$page" >>"$into/events"
    from=$(jq --raw-output '.end // empty' <<<"$page")
    if [ -z "$from" ]; then break; fi
  done
  jq --slurp --arg bot "$bot" --arg output messages --from-file "$page_filter" "$into/events" \
    >"$into/messages.json"
  rm "$into/events"
  jq --raw-output --arg bot "$bot" --arg output page --from-file "$page_filter" "$into/messages.json" \
    >"$into/messages.html"
  mkdir "$into/files"
  files=$(jq --raw-output '.messages[].file // empty | "\(.media)\t\(.path)"' "$into/messages.json")
  while IFS=$'\t' read -r media file; do
    if [ -n "$media" ]; then download "$media" "$into/$file"; fi
  done <<<"$files"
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
  '(.creator // "") as $creator | select($creator == $bot or ($creator | ghost)) | "\($creator) \(.room_id)"' |
  keep_portal_rooms)
# shellcheck disable=SC2016
ghosts=$(list "/v2/users?user_id=$(encode "$ghost")" users next_token \
  'select(.name | ghost) | .name')
room_count=$(grep --count . <<<"$rooms" || true)
ghost_count=$(grep --count . <<<"$ghosts" || true)
echo "$room_count portal rooms, $ghost_count ghosts"
if [ "$action" = count ]; then exit; fi

if [ "$action" = export ]; then
  if [ "$room_count" = 0 ]; then exit; fi
  # What people wrote to one another: no other account of this computer reads it.
  umask 077
  mkdir -- "$folder"
  while IFS= read -r -u 3 room; do
    export_room "$room"
    echo "room exported: $room"
  done 3<<<"$rooms"
  jq --null-input --raw-output --arg bot "$bot" --arg output index --from-file "$page_filter" \
    "$folder"/*/messages.json >"$folder/index.html"
  echo "$room_count rooms exported into $folder"
  exit
fi

while IFS= read -r -u 3 room; do
  if [ -z "$room" ]; then continue; fi
  delete_room "$room"
  echo "room deleted: $room"
done 3<<<"$rooms"
while IFS= read -r -u 3 user; do
  if [ -z "$user" ]; then continue; fi
  user=$(encode "$user")
  call PUT "/v2/users/$user" '{"displayname": "", "avatar_url": ""}' >/dev/null
  # Synapse deletes a hundred media at a time, the photos among them.
  deleted=1
  while [ "$deleted" -gt 0 ]; do
    deleted=$(call DELETE "/v1/users/$user/media" | jq .total)
  done
done 3<<<"$ghosts"
echo "$room_count rooms deleted, the names and photos of $ghost_count ghosts erased"

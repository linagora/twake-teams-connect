# What scripts/copied-rooms.sh writes when it exports the portal rooms. $output says which:
# - "messages": the messages of a room, from the list of its events as Synapse gives them. What was
#   deleted is left out, and an edited message has its last text;
# - "page": the page that shows these messages;
# - "index": the page that lists the rooms, from the messages of each.
#
# Anyone in a room may have sent it any event: a value that is no text counts as none, and the pages
# escape every value.

def text(value): [value? | strings][0];

def relation: [.content["m.relates_to"] | objects][0] // {};

# A deletion empties the content of a message.
def is_message: .type == "m.room.message" and .content != {};

def is_edit: is_message and relation.rel_type == "m.replace";

# The part of the path that comes from people keeps the characters that every system takes in the name
# of a file, and its end, which has the extension.
def file:
  (text(.filename) // text(.body) // "") as $name
  | ((text(.url) // "") | capture("^mxc://(?<server>[^/]+)/(?<id>[A-Za-z0-9_-]+)$")) as $media
  | {
      name: $name,
      image: (.msgtype == "m.image"),
      media: "\($media.server | @uri)/\($media.id)",
      path: "files/\($media.id)-\($name | gsub("[^\\p{L}\\p{N}._ -]"; "_") | .[-50:] | sub("[. ]+$"; ""))"
    };

# Beside a file, the body is its caption when the file's name is given apart (Matrix specification
# v1.19, Media captions).
def message_text($file):
  if $file == null then text(.body)
  elif text(.filename) == null or .filename == .body then null
  else text(.body)
  end;

def room:
  sort_by(.origin_server_ts)
  | (reduce (.[] | select(.type == "m.room.member")) as $member ({};
      text($member.content.displayname) as $name
      | if $name == null then . else .[$member.state_key] = $name end)) as $names
  # Only the sender of a message edits it.
  | (reduce (.[] | select(is_edit)) as $edit ({};
      [$edit.content["m.new_content"] | objects][0] as $content
      | if $content == null then .
        else .["\($edit.sender) \($edit | relation.event_id)"] = $content
        end)) as $edits
  | {
      name: ([.[] | select(.type == "m.room.name") | text(.content.name)] | last),
      people: [
        $names | to_entries[] | select(.key | startswith($bot) | not) | { id: .key, name: .value }
      ],
      messages: [
        .[]
        | select(is_message and (is_edit | not))
        | $edits["\(.sender) \(.event_id)"] as $edit
        | ($edit // .content) as $content
        | (($content | file) // null) as $file
        | {
            id: .event_id,
            at: (.origin_server_ts / 1000 | floor | todate),
            sender,
            name: ($names[.sender] // .sender),
            replyTo: text(relation["m.in_reply_to"].event_id),
            text: ($content | message_text($file)),
            html: text($content.formatted_body),
            file: $file,
            edited: ($edit != null)
          }
      ]
    };

def names: [.people[].name] | join(", ");

def title: .name // names;

def minute: sub("T"; " ") | sub(":[0-9]{2}Z$"; " UTC");

def document($title; body):
  @html "<!doctype html>\n<meta charset=\"utf-8\">\n<title>\($title)</title>\n"
  + "<style>body { font: 16px/1.5 sans-serif; margin: 2rem auto; max-width: 50rem; padding: 0 1rem }"
  + " time, blockquote { color: #595959 } p, blockquote { margin: 0.25rem 0; white-space: pre-wrap }"
  + " blockquote { border-left: 3px solid; padding-left: 0.5rem } article { margin: 1rem 0 }"
  + " img { max-width: 100% }</style>\n"
  + @html "<h1>\($title)</h1>\n"
  + ([body] | join("\n"));

def article($messages):
  $messages[.replyTo // ""] as $original
  | @html "<article><b>\(.name)</b> <time>\(.at | minute)</time>"
  + if $original == null then ""
    else @html "<blockquote>\($original.name) : \(($original.text // $original.file.name)[:200])</blockquote>"
    end
  + if .text == null then "" else @html "<p>\(.text)</p>" end
  + if .file == null then ""
    else
      (.file.path | split("/") | map(@uri) | join("/")) as $address
      | @html "<p><a href=\"\($address)\">"
      + if .file.image then @html "<img src=\"\($address)\" alt=\"\(.file.name)\">"
        else @html "\(.file.name)"
        end
      + "</a></p>"
    end
  + "</article>";

if $output == "messages" then room
elif $output == "page" then
  (.messages | INDEX(.id)) as $messages | document(title; .messages[] | article($messages))
else
  document("Microsoft Teams, Twake Chat";
    [
      inputs
      | {
          title: title,
          names: names,
          folder: (input_filename | split("/")[-2]),
          count: (.messages | length),
          first: (.messages[0].at // ""),
          last: (.messages[-1].at // "")
        }
    ]
    | sort_by(.title)[]
    | @html "<p><a href=\"\(.folder)/messages.html\">\(.title)</a> (\(.count)) <time>\(.first[:10]) → \(.last[:10])</time>\n\(.names)</p>")
end

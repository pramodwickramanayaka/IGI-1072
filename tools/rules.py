# Writes ../database.rules.json. Rules have no functions, so repeated checks are written out here once.
import json, pathlib

# ---- rooms ----
SEATS = 10
S = "root.child('rooms/'+$room+'/seats')"
def seat(i, f): return f"root.child('rooms/'+$room+'/seats/{i}/{f}').val()"
def seated(u): return "(" + " || ".join(f"{seat(i,'uid')} === {u}" for i in range(1, SEATS + 1)) + ")"
CODE = "$room.length === 8 && $room.matches(/^[A-HJ-NP-Z2-9]+$/)"
elsewhere = "(" + " && ".join(f"($n === '{i}' || {seat(i,'uid')} !== auth.uid)" for i in range(1, SEATS + 1)) + ")"
same = "(" + " || ".join(f"{seat(i,'created')} === newData.child('created').val()" for i in range(1, SEATS + 1)) + ")"
free = "(!data.exists() || data.child('seen').val() < now - 600000)"
leave = "(!newData.exists() && (!data.exists() || data.child('uid').val() === auth.uid))"
refresh = "(data.child('uid').val() === auth.uid && newData.child('created').val() === data.child('created').val())"
opening = f"(!{S}.exists() && newData.child('created').val() === now)"
joining = f"({same} && newData.child('created').val() > now - 43200000)"
take = f"({free} && {elsewhere} && ({opening} || {joining}))"
seat_write = f"auth != null && {CODE} && $n.matches(/^([1-9]|10)$/) && ({leave} || (newData.child('uid').val() === auth.uid && ({refresh} || {take})))"
msg_write = f"auth != null && ((auth.uid === $to && !newData.exists()) || (!data.exists() && newData.child('f').val() === auth.uid && $to !== auth.uid && {seated('auth.uid')} && {seated('$to')}))"

# ---- accounts ----
SIGNED = "auth != null && auth.token.email != null"          # a real account, not a guest
OWN = f"{SIGNED} && auth.uid === $uid"
GONE = "!newData.exists()"
def friend(a, b): return f"root.child('friends/'+{a}+'/'+{b}).exists()"
HAS_PROFILE = "root.child('profiles/'+auth.uid).exists()"
text = lambda lo, hi: f"newData.isString() && newData.val().length >= {lo} && newData.val().length <= {hi}"
NOPE = {".validate": False}

rules = {"rules": {".read": False, ".write": False,
 "config": {".read": "auth != null", ".write": False},

 # name -> account. "box" is the recovery email, locked with a key that only the Worker has.
 "usernames": {"$name": {
   ".read": True,
   ".write": f"{SIGNED} && ((!data.exists() && newData.child('uid').val() === auth.uid) || (data.child('uid').val() === auth.uid && ({GONE} || newData.child('uid').val() === auth.uid)))",
   ".validate": "$name.matches(/^[a-z0-9_]+$/) && $name.length >= 3 && $name.length <= 16 && newData.hasChildren(['uid','box']) && newData.parent().parent().child('profiles/'+auth.uid+'/user').val() === $name",
   "uid": {".validate": "newData.val() === auth.uid"},
   "box": {".validate": text(20, 600)},
   "$other": NOPE}},

 # What anyone who knows the player can see: name, username and which photo is current.
 "profiles": {"$uid": {
   ".read": "auth != null",
   ".write": OWN,
   ".validate": "newData.hasChildren(['name','user','show','pv'])",
   "name": {".validate": text(1, 16)},
   "user": {".validate": "newData.isString() && (data.val() === newData.val() || (!data.exists() && newData.parent().parent().parent().child('usernames/'+newData.val()+'/uid').val() === auth.uid))"},
   "show": {".validate": "newData.isBoolean()"},
   "pv": {".validate": "newData.isNumber() && newData.val() >= 0"},
   "$other": NOPE}},
 "photos": {"$uid": {
   ".read": "auth != null",
   ".write": f"{OWN} && ({GONE} || {HAS_PROFILE})",
   ".validate": "newData.isString() && newData.val().length <= 16000 && (newData.val().matches(/^preset:[1-5]$/) || newData.val().matches(/^data:image\\/(webp|jpeg|png);base64,[A-Za-z0-9+\\/=]+$/))"}},

 # Friends only.
 "presence": {"$uid": {
   ".read": f"{SIGNED} && (auth.uid === $uid || {friend('$uid', 'auth.uid')})",
   ".write": f"{OWN} && ({GONE} || {HAS_PROFILE})",
   ".validate": "newData.hasChildren(['seen'])",
   "seen": {".validate": "newData.val() === now"},
   "game": {".validate": "newData.isNumber() && newData.val() <= now + 60000"},
   "room": {".validate": "newData.isString() && newData.val().length === 8 && newData.val().matches(/^[A-HJ-NP-Z2-9]+$/)"},
   "$other": NOPE}},
 # What a player is listening to: title, channel, when it began and how long it is. Gone when it stops.
 "songs": {"$uid": {
   ".read": f"{SIGNED} && (auth.uid === $uid || {friend('$uid', 'auth.uid')})",
   ".write": f"{OWN} && ({GONE} || {HAS_PROFILE})",
   ".validate": "newData.hasChildren(['t', 's', 'd'])",
   "t": {".validate": "newData.isString() && newData.val().length >= 1 && newData.val().length <= 200"},
   "a": {".validate": "newData.isString() && newData.val().length <= 120"},
   "s": {".validate": "newData.isNumber() && newData.val() <= now + 60000"},
   "d": {".validate": "newData.isNumber() && newData.val() >= 0 && newData.val() <= 86400"},
   "$other": NOPE}},
 "playtime": {"$uid": {
   ".read": f"{SIGNED} && (auth.uid === $uid || ({friend('$uid', 'auth.uid')} && root.child('profiles/'+$uid+'/show').val() === true))",
   ".write": f"{OWN} && {GONE}",
   "$day": {
     ".write": f"{OWN} && ({GONE} || {HAS_PROFILE})",
     ".validate": "$day.matches(/^20[0-9][0-9][01][0-9][0-3][0-9]$/) && newData.isNumber() && newData.val() >= 0 && newData.val() <= 90000"}}},

 # A friendship is written for both players at once, and only by someone who was asked.
 "requests": {"$to": {
   ".read": f"{SIGNED} && auth.uid === $to",
   ".write": f"{SIGNED} && auth.uid === $to && {GONE}",
   "$from": {
     ".read": f"{SIGNED} && auth.uid === $from",
     ".write": f"{SIGNED} && (({GONE} && (auth.uid === $to || auth.uid === $from)) || (auth.uid === $from && $to !== $from && {HAS_PROFILE} && root.child('profiles/'+$to).exists() && !{friend('$to', '$from')}))",
     ".validate": "newData.val() === now"}}},
 "friends": {"$a": {
   ".read": f"{SIGNED} && auth.uid === $a",
   "$b": {
     ".write": f"{SIGNED} && (auth.uid === $a || auth.uid === $b) && ({GONE} || (!data.exists() && ((auth.uid === $a && root.child('requests/'+$a+'/'+$b).exists()) || (auth.uid === $b && root.child('requests/'+$b+'/'+$a).exists()))))",
     ".validate": "newData.val() === now && newData.parent().parent().child($b+'/'+$a).exists()"}}},
 "invites": {"$to": {
   ".read": f"{SIGNED} && auth.uid === $to",
   ".write": f"{SIGNED} && auth.uid === $to && {GONE}",
   "$from": {
     ".write": f"{SIGNED} && (({GONE} && auth.uid === $to) || (auth.uid === $from && {friend('$to', '$from')}))",
     ".validate": "newData.hasChildren(['code','at'])",
     "code": {".validate": "newData.isString() && newData.val().length === 8 && newData.val().matches(/^[A-HJ-NP-Z2-9]+$/)"},
     "at": {".validate": "newData.val() === now"},
     "$other": NOPE}}},

 "rooms": {"$room": {
  "seats": {".read": f"auth != null && {CODE}", "$n": {".write": seat_write,
    ".validate": "newData.hasChildren(['uid','name','created','seen','sid'])",
    "uid": {".validate": "newData.val() === auth.uid"},
    "name": {".validate": text(1, 16)},
    "created": {".validate": "newData.isNumber()"},
    "seen": {".validate": "newData.val() === now"},
    "sid": {".validate": "newData.isString() && newData.val().length <= 16"},
    "pv": {".validate": "newData.isNumber()"},
    "$other": NOPE}},
  "sig": {"$to": {".read": "auth != null && auth.uid === $to", ".write": f"auth != null && auth.uid === $to && {GONE}",
    "$id": {".write": msg_write,
     ".validate": "newData.hasChildren(['f','s','t','d'])",
     "f": {".validate": "newData.isString()"},
     "s": {".validate": "newData.isString() && newData.val().length <= 16"},
     "t": {".validate": "newData.isString() && newData.val().length <= 16"},
     "d": {".validate": "newData.isString() && newData.val().length <= 9000"},
     "$other": NOPE}}},
  "$other": NOPE}}}}

out = pathlib.Path(__file__).resolve().parent.parent / 'database.rules.json'
out.write_text(json.dumps(rules, indent=2) + '\n')
print(len(json.dumps(rules)), 'characters')

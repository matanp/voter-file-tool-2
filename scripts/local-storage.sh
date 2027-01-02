# Local file storage: `rclone serve s3` over a plain folder, standing in for Cloudflare R2.
# Source this file (Bash 3.2 or later); don't run it. Each function prints its error and returns 1.
# The bucket is the vft-local folder inside DIR, and an object's key is its path in there.
# The secret is new each time this is sourced, unless the env sets it: a web page open in your own browser can reach
# 127.0.0.1, and rclone lets any origin read a correctly signed request. rclone and both apps must share one value.
LOCAL_STORAGE_BUCKET=vft-local
LOCAL_STORAGE_KEY_ID=localdev
LOCAL_STORAGE_SECRET=${LOCAL_STORAGE_SECRET:-$(openssl rand -hex 32)}

# local_storage_check_rclone: rclone is installed, and is 1.76 or later. Older ones start, then fail in use:
# - before 1.75.2, they refuse the browser's preflight check for an upload to a signed URL, so uploads from the app fail
# - 1.75.2 ignores the ETag condition on a copy, which resignation letters rely on
local_storage_check_rclone() {
  command -v rclone >/dev/null || {
    echo "local storage: rclone isn't installed (macOS: brew install rclone; others: https://rclone.org/install/)" >&2
    return 1
  }
  [[ $(rclone version 2>/dev/null) =~ ^rclone\ v([0-9]+)\.([0-9]+)(\.[0-9]+)? ]] || {
    echo "local storage: couldn't tell which version of rclone is installed; it needs 1.76 or later" >&2
    return 1
  }
  ((BASH_REMATCH[1] > 1 || BASH_REMATCH[1] == 1 && BASH_REMATCH[2] >= 76)) || {
    echo "local storage: rclone ${BASH_REMATCH[1]}.${BASH_REMATCH[2]}${BASH_REMATCH[3]} is too old; it needs 1.76 or later (https://rclone.org/install/)" >&2
    return 1
  }
}

# local_storage_check PORT: rclone will do, and nothing listens on PORT. rclone itself doesn't notice a server
# that listens on every interface: it starts beside it.
local_storage_check() {
  local_storage_check_rclone || return 1
  if (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; then
    echo "local storage: port $1 is in use" >&2
    return 1
  fi
}

# local_storage_env PORT: export the settings both apps read. Export them in the servers' process env, which wins
# over their .env files.
local_storage_env() {
  export R2_ENDPOINT="http://127.0.0.1:$1" R2_BUCKET_NAME="$LOCAL_STORAGE_BUCKET"
  export R2_ACCESS_KEY_ID="$LOCAL_STORAGE_KEY_ID" R2_SECRET_ACCESS_KEY="$LOCAL_STORAGE_SECRET"
}

# local_storage_serve DIR PORT ORIGIN: create DIR and the bucket, then become rclone. Run it in the background
# (it changes the umask and replaces the shell): its $! is rclone's PID. DIR is absolute. ORIGIN is the frontend's exact origin (http://host:port), the only one
# that passes the browser's preflight check for uploads; rclone takes one per process.
local_storage_serve() {
  umask 077   # the files hold voter data
  mkdir -p "$1/$LOCAL_STORAGE_BUCKET" || return 1
  # --config "" ignores the user's own rclone remotes. The default 5-minute folder cache would hide files that
  # another rclone, or a person, adds to DIR.
  # The key goes in the env, in rclone's CSV form, because other users can read a process's arguments.
  export RCLONE_AUTH_KEY="\"$LOCAL_STORAGE_KEY_ID,$LOCAL_STORAGE_SECRET\""
  exec rclone serve s3 "$1" --config "" --addr "127.0.0.1:$2" --dir-cache-time 0s --allow-origin "$3"
}

# local_storage_wait PID PORT: wait up to 10 s for the rclone with that PID to answer.
local_storage_wait() {
  local i
  for ((i = 0; i < 50; i++)); do
    kill -0 "$1" 2>/dev/null || break
    ! curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$2/" || return 0
    sleep 0.2
  done
  echo "local storage: rclone didn't start on port $2" >&2
  return 1
}

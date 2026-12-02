#!/bin/bash
# Sign in without Google: insert a database session for an existing local user and print its token.
# The app uses Auth.js database sessions, so a Session row + an `authjs.session-token` cookie is a login.
# Usage:
#   session.sh [--db NAME] <Developer|Admin|Leader|RequestAccess|ReadAccess>  -> token for the first such user (by id)
#   session.sh --db NAME --user ID <Privilege>                    -> token for that user; fails if not that privilege
#   session.sh --db NAME --jurisdiction "ROCHESTER 17" <Privilege>    -> token for the one such user with that
#                                              active-term jurisdiction ("CITY", "CITY N" or "CITY LD N")
#   session.sh [--db NAME] --list                                 -> users, privilege, active-term jurisdictions
#   session.sh [--db NAME] --cleanup                              -> delete every session this script made in the DB
# --db defaults to the container's POSTGRES_DB; --user and --jurisdiction require it. LOCAL DB ONLY (frontend-postgres-1).
set -euo pipefail
die() { echo "session.sh: $*" >&2; exit 1; }
usage() { sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 1; }

DB=
USER_ID=
JUR=
ACTION=
while [[ $# -gt 0 ]]; do
  case $1 in
    --db|--user|--jurisdiction)
      [[ $# -ge 2 ]] || die "$1 needs a value"
      case $1 in
        --db) DB=$2 ;;
        --user) USER_ID=$2 ;;
        --jurisdiction) JUR=$2 ;;
      esac
      shift 2 ;;
    -h|--help) sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    --list|--cleanup|Developer|Admin|Leader|RequestAccess|ReadAccess)
      [[ -z $ACTION ]] || usage
      ACTION=$1; shift ;;
    *) usage ;;
  esac
done
[[ -n $ACTION ]] || usage
[[ -z $USER_ID || -z $JUR ]] || die "use --user or --jurisdiction, not both"
[[ ( -z $USER_ID && -z $JUR ) || $ACTION != --* ]] || die "--user and --jurisdiction need a privilege, not $ACTION"
# Picking a user is for test DBs (persona runs), so a forgotten --db can't put a session in the default DB.
[[ ( -z $USER_ID && -z $JUR ) || -n $DB ]] || die "--user and --jurisdiction need --db NAME"
[[ -z $DB || $DB =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || die "bad --db name '$DB'"

C=frontend-postgres-1
U=$(docker exec $C printenv POSTGRES_USER)
D=${DB:-$(docker exec $C printenv POSTGRES_DB)}
# SQL goes in on stdin, so values are passed as psql variables (:'name') and quoted by psql.
psql() { docker exec -i $C psql -U "$U" -d "$D" -X -q -tA -v ON_ERROR_STOP=1 "$@"; }

case $ACTION in
  --list)
    psql -F ' | ' <<'SQL' ;;
select u.id, u."privilegeLevel",
    coalesce(string_agg(j."cityTown" || ' LD ' || coalesce(j."legDistrict"::text, '*'), ', '), '-')
  from "User" u left join "UserJurisdiction" j on j."userId" = u.id
    and j."termId" = (select id from "CommitteeTerm" where "isActive" limit 1)
  group by u.id, u."privilegeLevel" order by 2, 1
SQL
  --cleanup)
    n=$(psql <<'SQL'
with d as (delete from "Session" where "sessionToken" like 'run-frontend-%' returning 1) select count(*) from d
SQL
    )
    echo "session.sh: deleted $n session(s) from $D" >&2 ;;
  *)
    if [[ -n $USER_ID ]]; then
      uid=$(psql -v uid="$USER_ID" -v priv="$ACTION" <<'SQL'
select id from "User" where id = :'uid' and "privilegeLevel"::text = :'priv'
SQL
      )
      [[ -n $uid ]] || die "no user $USER_ID with privilegeLevel $ACTION in $D (see --list)"
    elif [[ -n $JUR ]]; then
      # "ROCHESTER 17", "ROCHESTER LD 17" or "ROCHESTER" (no LD: a whole-town jurisdiction).
      JUR=$(echo "$JUR" | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//')
      j=$(echo "$JUR" | sed -E 's/[[:space:]]+[Ll][Dd][[:space:]]+([0-9]+)$/ \1/')
      if [[ $j =~ ^(.*[^[:space:]])[[:space:]]+([0-9]+)$ ]]; then
        town=${BASH_REMATCH[1]} ld=${BASH_REMATCH[2]}
      else
        town=$JUR ld=
      fi
      uids=$(psql -v priv="$ACTION" -v town="$town" -v ld="$ld" <<'SQL'
select distinct u.id from "User" u join "UserJurisdiction" j on j."userId" = u.id
  where u."privilegeLevel"::text = :'priv' and upper(j."cityTown") = upper(:'town')
    and coalesce(j."legDistrict"::text, '') = :'ld'
    and j."termId" = (select id from "CommitteeTerm" where "isActive" limit 1)
  order by 1
SQL
      )
      [[ -n $uids ]] || die "no $ACTION with active-term jurisdiction '$JUR' in $D (see --list)"
      [[ $uids != *$'\n'* ]] || die "more than one $ACTION with jurisdiction '$JUR' in $D; use --user:"$'\n'"$uids"
      uid=$uids
    else
      uid=$(psql -v priv="$ACTION" <<'SQL'
select id from "User" where "privilegeLevel"::text = :'priv' and id <> 'system' order by id limit 1
SQL
      )
      [[ -n $uid ]] || die "no user with privilegeLevel $ACTION in $D (see --list)"
    fi
    tok="run-frontend-$(echo "$ACTION" | tr A-Z a-z)-$(date +%s)-$RANDOM"
    # updatedAt has no DB default (Prisma @updatedAt), so it must be given.
    psql -v tok="$tok" -v uid="$uid" >/dev/null <<'SQL'
insert into "Session" ("sessionToken", "userId", expires, "updatedAt")
  values (:'tok', :'uid', now() + interval '1 day', now())
SQL
    echo "$tok" ;;
esac

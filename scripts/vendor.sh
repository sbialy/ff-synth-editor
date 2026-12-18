#!/bin/sh
# Re-copy the firmware sources this editor builds against from a tracker-ff checkout (read-only source, never modified), at a tracker-ff RELEASE TAG.
# Usage: scripts/vendor.sh [PIN] [path-to-tracker-ff-checkout]      (default PIN: the line of scripts/firmware-pin, checkout from POLY_REPO)
# PIN is a release tag tracker-ff-vX.Y.Z, or a PRE-RELEASE pin rc:<40 hex commit>@<branch> (below).
# Maintainer tool: it needs local checkouts of tracker-ff and of the module repository (POLY_REPO, POLY_ENGINES_OS_REPO, no defaults).
# The editor is meant to match the firmware a user runs, so the pin is the release tag and nothing else: a short commit, a branch or a
# tag of another form is refused. The tag, its commit and the version go into vendor/FIRMWARE.json (generated, read by scripts/build.ts, the
# server, the page and test/sync.test.ts) and vendor/PROVENANCE.md. The version in the tag name must equal SYNTH_OPEN_VER of version.mk at
# that tag, or this script stops.
#
# PRE-RELEASE pin (rc): before a release is tagged, rc:<full commit>@<integration branch> vendors that commit (it must be on the branch). The
# version is version.mk's SYNTH_OPEN_VER, FIRMWARE.json gets "rc": {commit, branch} and the label "tracker-ff X.Y.Z RC". Nothing that releases
# or publishes takes an rc pin: the release server (POLY_RELEASE=1), scripts/pages.ts and the release checks of test/sync.test.ts refuse it unless
# POLY_ALLOW_RC=1 is set for a local check. Moving to the release is one line of scripts/firmware-pin (the tag) and a re-run of this script.
#
# Layout from tracker-ff 1.4.0 on: the firmware tree builds in five (synth-open/engines.mk SYNTH_ENGINES_ALL: ACD FAT VAP WTFM PERC).
# Every other engine is a card plugin whose source lives in a module repository, pinned by tag and commit in engines/external.lock.json:
#  - engines-os (public): CHIP (Polyend's open Chiptune voice) and the ten OpenTracker 3.x module engines JU6 FM4 DTYPE CSTYPE ATYPE TTYPE 8TYPE
#    HANDTYPE BTYPE ARCTYPE. Their engine tables and DSP (src/synth-open/engine_<id>.cpp and the DSP file of the module repository's engines.json)
#    are read with git archive from the pinned commit of a local checkout (POLY_ENGINES_OS_REPO) and compiled into the native host. The module
#    repository's vendored SDK (sdk/files/) must equal the firmware's files, or this script stops.
#  - engines (ff-engines, source not published): PHZ, PLK and ALCO, our own. Their source is NOT copied: they run as runtime wasm modules
#    (modules.lock.json, scripts/modules.ts). The lock's engines set must name the tag and commit external.lock.json pins. Only POLY_PRIVATE_SOURCE=1
#    (maintainers) reads the sources from that tag (checkout in POLY_ENGINES_REPO) into git ignored paths of vendor/poly, for the dev-only linked wasm reference.
# The release set is the built-in engines plus every engine row of engines/engines.json without an "optional" group. A row is either an
# engines.mk SYNTH_ENGINES_EXT engine with its engine_list.h line, or an engine that engine_list.h does not list at all (ALCO in 1.4.0): the
# device adds such a plugin at run time with the numbers of its .plg (open::engineListAdd), FIRMWARE.json lists it under "unlisted" with the
# numbers of its engines.json row and the editor's wasm host adds it the same way. FW_TRIM is never defined.
#
# Copies (everything read with git archive, never from a working tree: the checkout may be being edited): synth-open/ (shim, codec, the
# engine tables of the built-in engines, the OpenTracker core headers in ot/), the engines-os sources above, the open Chiptune voice core
# core/synth/engines/ChiptuneSynthVoice (headers, the CHIP plugin's chip_voice.cpp is the compiled copy), fmt, the exact header closure of the
# host build from synth/include, util/include and util/3rdparty, engines.mk and the licences. Then it applies scripts/shim.patch, the editor-only
# overlay (held notes, voices above the firmware cap), see the header of that file.
set -eu
HERE="$(cd "$(dirname "$0")/.." && pwd)"
TAG="${1:-${POLY_TAG:-$(sed -n '/^[^#]/{p;q;}' "$HERE/scripts/firmware-pin")}}"
RC_COMMIT=""; RC_BRANCH=""
case "$TAG" in
  tracker-ff-v[0-9]*.[0-9]*.[0-9]*) ;;
  rc:*@*)   # pre-release: a full 40 hex commit on a named branch, nothing shorter
    RC_COMMIT="${TAG#rc:}"; RC_COMMIT="${RC_COMMIT%%@*}"; RC_BRANCH="${TAG#*@}"
    if ! printf '%s' "$RC_COMMIT" | grep -Eq '^[0-9a-f]{40}$' || [ -z "$RC_BRANCH" ]; then
      echo "vendor.sh: '$TAG' is not a pre-release pin (rc:<40 hex commit>@<branch>)" >&2; exit 2
    fi ;;
  *) echo "vendor.sh: '$TAG' is not a tracker-ff release tag (tracker-ff-vX.Y.Z). Raw commits are not accepted (a pre-release is rc:<40 hex commit>@<branch>)." >&2; exit 2 ;;
esac
REPO="${2:-${POLY_REPO:?vendor.sh: pass the tracker-ff checkout as the second argument or set POLY_REPO}}"
OS_REPO="${POLY_ENGINES_OS_REPO:?vendor.sh: set POLY_ENGINES_OS_REPO to a checkout of the module repository}"
PRIV_REPO="${POLY_ENGINES_REPO:-}"
DST="$HERE/vendor"
if [ -n "$RC_COMMIT" ]; then
  COMMIT="$(git -C "$REPO" rev-parse --verify -q "$RC_COMMIT^{commit}")" || { echo "vendor.sh: commit $RC_COMMIT not found in $REPO" >&2; exit 1; }
  git -C "$REPO" rev-parse --verify -q "refs/heads/$RC_BRANCH" >/dev/null || { echo "vendor.sh: branch $RC_BRANCH not found in $REPO" >&2; exit 1; }
  git -C "$REPO" merge-base --is-ancestor "$COMMIT" "refs/heads/$RC_BRANCH" || { echo "vendor.sh: $RC_COMMIT is not on $RC_BRANCH" >&2; exit 1; }
  VERSION="$(git -C "$REPO" show "$COMMIT:version.mk" | sed -n 's/^SYNTH_OPEN_VER *:= *//p' | head -1)"
  TAGOBJ=""
else
  VERSION="${TAG#tracker-ff-v}"
  COMMIT="$(git -C "$REPO" rev-parse --verify -q "refs/tags/$TAG^{commit}")" || { echo "vendor.sh: tag $TAG not found in $REPO" >&2; exit 1; }
  TAGOBJ="$(git -C "$REPO" rev-parse "refs/tags/$TAG")"
fi
COMMIT_DATE="$(git -C "$REPO" log -1 --format=%cs "$COMMIT")"
git -C "$REPO" cat-file -e "$COMMIT:engines/external.lock.json" 2>/dev/null || {
  echo "vendor.sh: $TAG has no engines/external.lock.json: this vendor.sh reads the module layout of tracker-ff 1.2.0 and later" >&2; exit 1; }
SRC="$(mktemp -d)"; OS="$(mktemp -d)"; PRIV="$(mktemp -d)"; trap 'rm -rf "$SRC" "$OS" "$PRIV"' EXIT
git -C "$REPO" archive "$COMMIT" synth synth-open util core/synth/engines core/config core/source/tapeFx.h licenses LICENSE version.mk engines/external.lock.json engines/engines.json | tar -x -C "$SRC"
cd "$SRC"
FWVER="$(sed -n 's/^SYNTH_OPEN_VER *:= *//p' version.mk | head -1)"
[ -n "$VERSION" ] && [ "$FWVER" = "$VERSION" ] || { echo "vendor.sh: tag $TAG says $VERSION but version.mk at that tag has SYNTH_OPEN_VER $FWVER" >&2; exit 1; }

jget() { python3 -I -c 'import json,sys
d=json.load(open(sys.argv[1]))
for k in sys.argv[2].split("."): d=d[k]
print(d)' "$@"; }

# ---- engine sets of the tag
BUILTIN="$(sed -n 's/^SYNTH_ENGINES_ALL *:= *//p' synth-open/engines.mk)"
DEFAULT_SET="$(sed -n 's/^SYNTH_ENGINES_DEFAULT *:= *//p' synth-open/engines.mk)"
STOCK="$(sed -n 's/^SYNTH_ENGINES_STOCK *:= *//p' synth-open/engines.mk)"
EXT="$(sed -n 's/^SYNTH_ENGINES_EXT *:= *//p' synth-open/engines.mk)"
[ -n "$BUILTIN" ] && [ -n "$EXT" ] || { echo "vendor.sh: synth-open/engines.mk at $TAG has no SYNTH_ENGINES_ALL or SYNTH_ENGINES_EXT" >&2; exit 1; }
[ "$BUILTIN" = "$STOCK" ] || { echo "vendor.sh: engines.mk at $TAG builds in '$BUILTIN' but the stock image is '$STOCK'" >&2; exit 1; }
# the plugin engines that ship (engines.json rows without an optional group): "NAME id repo stored patch listed" lines. A listed row (an engines.mk
# SYNTH_ENGINES_EXT engine) must have its engine_list.h line with the same numbers. An unlisted row (no engine_list.h line, not in SYNTH_ENGINES_EXT:
# the device adds it at run time from its .plg) must not take a stored, patch or type number engine_list.h gives another engine.
ROWS="$(python3 -I -c 'import json,re,sys
el=open("synth-open/engine_list.h").read()
ext=sys.argv[2].split()
rows=[e for e in json.load(open(sys.argv[1]))["engines"] if not e.get("optional")]
line=lambda n: re.search(r"SYNTH_ENGINE\(%s, (\d+), (?:static_cast<polysynth::InstrumentTypeId>\()?([^,)]+)\)?, \w+, \w+, (0x[0-9A-Fa-f]+|\d+)," % re.escape(n), el)
listed=[e["name"] for e in rows if line(e["name"])]
if sorted(listed)!=sorted(ext): sys.exit("engines/engines.json ships %s with an engine_list.h line but engines.mk SYNTH_ENGINES_EXT is %s" % (" ".join(listed), " ".join(ext)))
taken=[(int(m.group(1)), int(m.group(3),0)) for m in re.finditer(r"SYNTH_ENGINE\(\w+, (\d+), (?:static_cast<polysynth::InstrumentTypeId>\()?([^,)]+)\)?, \w+, \w+, (0x[0-9A-Fa-f]+|\d+),", el)]
for e in rows:
    m=line(e["name"])
    if m:
        if int(m.group(1))!=e["stored"] or int(m.group(3),0)!=e["patch"]: sys.exit("%s: engines.json stored %d patch %d, engine_list.h %s" % (e["name"],e["stored"],e["patch"],m.group(0)))
    elif any(e["stored"]==s or e["patch"]==p or e["type"]==p for s,p in taken): sys.exit("%s: engines.json stored %d patch %d type %d, a number engine_list.h gives another engine" % (e["name"],e["stored"],e["patch"],e["type"]))
    elif e["patch"]!=e["type"]: sys.exit("%s: an unlisted engine needs patch == type (open::engineListAdd)" % e["name"])
    print(e["name"], e["id"], e["repo"], e["stored"], e["patch"], 1 if m else 0)' engines/engines.json "$EXT")" || { echo "vendor.sh: engine rows of $TAG do not agree (above)" >&2; exit 1; }
UNLISTED="$(echo "$ROWS" | awk '$6 == 0 {print $1}' | tr '\n' ' ' | sed 's/ $//')"
# every engine in the order of engine_list.h (the firmware's model list order), then the unlisted plugin engines in stored order
ORDER="$(sed -n 's/^SYNTH_ENGINE(\([A-Z0-9]*\),.*/\1/p' synth-open/engine_list.h | tr '\n' ' ')"
ALL=""; for e in $ORDER; do case " $BUILTIN $EXT " in *" $e "*) ALL="$ALL $e" ;; esac; done
for e in $BUILTIN $EXT; do case " $ALL " in *" $e "*) ;; *) echo "vendor.sh: $e has no SYNTH_ENGINE line in engine_list.h at $TAG" >&2; exit 1 ;; esac; done
ALL="$ALL $(echo "$ROWS" | awk '$6 == 0' | sort -k4 -n | awk '{print $1}' | tr '\n' ' ')"; ALL="$(echo $ALL)"
RELEASE="$ALL"

# ---- module repositories pinned by engines/external.lock.json
OS_TAG="$(jget engines/external.lock.json sets.engines-os.tag)"
OS_COMMIT="$(jget engines/external.lock.json sets.engines-os.tag_commit)"
OS_REPO_NAME="$(jget engines/external.lock.json sets.engines-os.repo)"
GOT="$(git -C "$OS_REPO" rev-parse --verify -q "refs/tags/$OS_TAG^{commit}")" || { echo "vendor.sh: tag $OS_TAG (external.lock.json engines-os) not found in $OS_REPO" >&2; exit 1; }
[ "$GOT" = "$OS_COMMIT" ] || { echo "vendor.sh: $OS_TAG is $GOT in $OS_REPO but $TAG external.lock.json pins $OS_COMMIT" >&2; exit 1; }
git -C "$OS_REPO" archive "$OS_COMMIT" engines.json src/synth-open sdk/files licenses | tar -x -C "$OS"
# the SDK the module repository was built against (sdk/files/) against the firmware's own files. Up to 1.2.0 they were equal. The 1.4.0 firmware pins
# engines-os v1.4.0, built against an earlier 1.4.0 development SDK (plug_abi.h ABI 1.2, the CHIP storage before its host size, ...): the firmware
# accepts the .plg files (same ABI major), so a difference is recorded (FIRMWARE.json modules.sdkDrift, PROVENANCE.md) and the editor compiles the
# module sources against the firmware's headers. A file the firmware does not have at all still stops this script.
( cd "$OS/sdk/files" && find . -type f | sed 's|^\./||' | sort ) > "$OS/sdkfiles"
SDK_DRIFT=""
while read -r f; do
  [ -f "$SRC/$f" ] || { echo "vendor.sh: $OS_REPO_NAME $OS_TAG sdk/files/$f is not a file of $TAG" >&2; exit 1; }
  cmp -s "$OS/sdk/files/$f" "$SRC/$f" || SDK_DRIFT="$SDK_DRIFT $f"
done < "$OS/sdkfiles"
SDK_DRIFT="${SDK_DRIFT# }"
[ -z "$SDK_DRIFT" ] || echo "vendor.sh: note: $OS_REPO_NAME $OS_TAG was built against SDK files that differ from $TAG: $SDK_DRIFT" >&2
OS_ROWS="$(python3 -I -c 'import json,sys
for e in json.load(open(sys.argv[1]))["engines"]: print(e["name"], e["def"], e["dsp"], e["stored"], e["patch"])' "$OS/engines.json")"
OS_ENGINES=""; OS_SRCS=""
while read -r name def dsp stored patch; do
  case " $EXT " in *" $name "*) ;; *) echo "vendor.sh: $OS_REPO_NAME $OS_TAG builds $name, which $TAG does not ship" >&2; exit 1 ;; esac
  echo "$ROWS" | grep -q "^$name [a-z0-9]* tracker-engines-os $stored $patch 1\$" || { echo "vendor.sh: $name numbers in $OS_REPO_NAME ($stored/$patch) are not the ones of $TAG engines/engines.json" >&2; exit 1; }
  OS_ENGINES="$OS_ENGINES $name"; OS_SRCS="$OS_SRCS synth-open/$def synth-open/$dsp"
done <<EOF
$OS_ROWS
EOF
OS_ENGINES="${OS_ENGINES# }"
cp -R "$OS/src/synth-open/." "$SRC/synth-open/"
rm -rf "$SRC/synth-open/plug/synth"   # the card plugin wrappers (plug/synth/*_plug.cpp) are not the editor's

PRIV_TAG="$(jget engines/external.lock.json sets.engines.tag)"
PRIV_COMMIT="$(jget engines/external.lock.json sets.engines.tag_commit)"
PRIV_ENGINES="$(echo "$ROWS" | awk '$3 != "tracker-engines-os" {print $1}' | tr '\n' ' ' | sed 's/ $//')"
for e in $EXT $UNLISTED; do case " $OS_ENGINES $PRIV_ENGINES " in *" $e "*) ;; *) echo "vendor.sh: no module repository builds $e" >&2; exit 1 ;; esac; done
LOCK="$HERE/modules.lock.json"
# modules.lock.json must pin the module releases the firmware pins: per set the tag and commit (and the repository of a public set: a private set does
# not name its repository, repo_env does), and the sha256 of every .wasm and .json and of the notice files (the published release assets) of every set.
# A set may override one engine with a later commit ("overrides", none since 1.4.0).
python3 -I -c 'import json,sys
ext=json.load(open(sys.argv[1]))["sets"]; lock=json.load(open(sys.argv[2]))["sets"]; bad=[]
for n in ("engines-os","effects-os","engines","effects"):
    e=ext.get(n); l=lock.get(n)
    if not e or not l: bad.append("set %s missing (firmware %s, editor %s)" % (n, bool(e), bool(l))); continue
    for k in ("repo","tag","tag_commit"):
        if k=="repo" and e["visibility"]=="private": continue
        if e[k]!=l.get(k): bad.append("%s %s: firmware %s, editor %s" % (n,k,e[k],l.get(k)))
    want={f:h for f,h in list(e["files"].items())+list(e.get("notice_files",{}).items()) if f.endswith((".wasm",".json",".md",".txt"))}
    ovr=set(i+x for i in l.get("overrides",{}) for x in (".wasm",".json"))
    for f,h in want.items():
        if f in ovr: continue
        if f in l["files"] and l["files"][f]!=h: bad.append("%s %s: firmware sha256 %s, editor %s" % (n,f,h,l["files"][f]))
        elif f not in l["files"]: bad.append("%s %s: pinned by the firmware, not in modules.lock.json" % (n,f))
if bad: sys.exit("\n".join(bad))' engines/external.lock.json "$LOCK" || {
  echo "vendor.sh: modules.lock.json does not pin the module releases $TAG engines/external.lock.json pins (above)" >&2; exit 1; }
# PLK override: "commit wasm_sha256 plg_sha256" or empty
PLK_OVR="$(python3 -I -c 'import json,sys
o=json.load(open(sys.argv[1]))["sets"]["engines"].get("overrides",{}).get("pluck")
print("%s %s %s %s" % (o["commit"], o["version"], o["wasm_sha256"], o.get("plg_sha256","")) if o else "")' "$LOCK")"
PLK_OVR_COMMIT="${PLK_OVR%% *}"
# the unpublished sources (their src/ layout is the firmware's synth-open/ layout) and where they sit in vendor/poly
PRIV_FILES="synth-open/engine_phz.cpp synth-open/phz/phz.cpp synth-open/phz/phz.h synth-open/engine_pluck.cpp synth-open/pluck/pluck.cpp synth-open/pluck/pluck.h synth-open/engine_alco.cpp synth-open/alco/alco.cpp synth-open/alco/alco.h synth-open/alco/alco_chord.h synth-open/alco/alco_wave.h"
if [ "${POLY_PRIVATE_SOURCE:-0}" = 1 ]; then
  [ -n "$PRIV_REPO" ] || { echo "vendor.sh: POLY_PRIVATE_SOURCE=1 needs POLY_ENGINES_REPO, a checkout of the engines repository" >&2; exit 1; }
  GOT="$(git -C "$PRIV_REPO" rev-parse --verify -q "refs/tags/$PRIV_TAG^{commit}")" || { echo "vendor.sh: tag $PRIV_TAG not found in $PRIV_REPO" >&2; exit 1; }
  [ "$GOT" = "$PRIV_COMMIT" ] || { echo "vendor.sh: $PRIV_TAG is $GOT in $PRIV_REPO but external.lock.json says $PRIV_COMMIT" >&2; exit 1; }
  git -C "$PRIV_REPO" archive "$PRIV_COMMIT" $(for f in $PRIV_FILES; do echo "src/$f"; done) | tar -x -C "$PRIV"
  cp -R "$PRIV/src/synth-open/." "$SRC/synth-open/"
  if [ -n "$PLK_OVR" ]; then   # PLK from the override commit, so the linked reference is the engine the runtime module was built from
    git -C "$PRIV_REPO" cat-file -e "$PLK_OVR_COMMIT^{commit}" || { echo "vendor.sh: override commit $PLK_OVR_COMMIT not found in $PRIV_REPO" >&2; exit 1; }
    git -C "$PRIV_REPO" archive "$PLK_OVR_COMMIT" src/synth-open/engine_pluck.cpp src/synth-open/pluck | tar -x -C "$PRIV"
    cp -R "$PRIV/src/synth-open/." "$SRC/synth-open/"
  fi
fi

# ---- the sources the host compiles: the built-in engines from engines.mk, the engines-os ones from the module repository
printf 'probe:\n\t@echo "SRCS=$(SYNTH_ENGINE_SRCS)"\n\t@echo "CORE=$(foreach e,$(SYNTH_ENGINES_SEL),$(SYNTH_ENGINE_CORE_SRCS_$(e)))"\n' > "$SRC/probe.mk"
PROBE="$(make -s -f synth-open/engines.mk -f "$SRC/probe.mk" probe SYNTH_ENGINES="$BUILTIN")"
ENGINE_SRCS="$(echo "$PROBE" | sed -n 's/^SRCS=//p')"
CORE_SRCS="$(echo "$PROBE" | sed -n 's/^CORE=//p')"
[ -n "$ENGINE_SRCS" ] || { echo "vendor.sh: could not read the engine sources from synth-open/engines.mk" >&2; exit 1; }
COMMON="synth-open/open_synth.cpp synth-open/open_cold.cpp synth-open/open_patchio.cpp synth-open/ot/audio/governor.cpp synth-open/ot/audio/cpu_meter.cpp"
SO_ALL="$COMMON"; for f in $ENGINE_SRCS; do SO_ALL="$SO_ALL synth-open/$f"; done; SO_ALL="$SO_ALL $OS_SRCS"; for f in $CORE_SRCS; do SO_ALL="$SO_ALL core/$f"; done
for f in $SO_ALL; do [ -f "$f" ] || { echo "vendor.sh: $f is missing" >&2; exit 1; }; done
# the private sources are listed in FIRMWARE.json "sources" (scripts/build.ts leaves them out), the header closure takes them only with POLY_PRIVATE_SOURCE=1
SO_ALL="$SO_ALL synth-open/engine_phz.cpp synth-open/phz/phz.cpp synth-open/engine_pluck.cpp synth-open/pluck/pluck.cpp synth-open/engine_alco.cpp synth-open/alco/alco.cpp"
SO=""; for f in $SO_ALL; do case " $PRIV_FILES " in *" $f "*) [ "${POLY_PRIVATE_SOURCE:-0}" = 1 ] && SO="$SO $f" ;; *) SO="$SO $f" ;; esac; done
DEFS=""; for e in $ALL; do case " $PRIV_ENGINES " in *" $e "*) [ "${POLY_PRIVATE_SOURCE:-0}" = 1 ] && DEFS="$DEFS -DSYNTH_ENGINE_$e" ;; *) DEFS="$DEFS -DSYNTH_ENGINE_$e" ;; esac; done

rm -rf "$DST/poly"; mkdir -p "$DST/poly"
# header closure, computed by the compiler (x86_64, as the host build)
DEPS="$(clang++ -arch x86_64 -std=c++20 -M -I "$HERE/host/compat" -I synth/include -I util/include -I util/3rdparty -I synth-open -I synth-open/ot -I "$HERE/host" -I core/synth -I core/synth/engines \
  "-D_GLIBCXX_THROW_OR_ABORT(x)=__builtin_abort()" -DFEATURE_SYNTH_OPEN -DOPEN_HOST_TEST $DEFS $SO | tr -s ' \\\n' '\n' | grep -E '^(synth|util|synth-open|core)/.*\.(h|hpp)$' | sort -u)"
{ echo $SO | tr ' ' '\n'; echo "$DEPS"; echo synth-open/engines.mk; ls synth-open/*.h synth-open/ot/audio/*.h synth-open/ot/audio/engines/*.h synth-open/ot/model/*.h synth-open/ot/*.h synth-open/ot-synths/*/*.h; } | sort -u | while read -r f; do
  mkdir -p "$DST/poly/$(dirname "$f")"; cp "$f" "$DST/poly/$f"
done
if [ "${POLY_PRIVATE_SOURCE:-0}" = 1 ]; then
  for f in $PRIV_FILES; do mkdir -p "$DST/poly/$(dirname "$f")"; cp "$f" "$DST/poly/$f"; done   # git ignored, see .gitignore
fi
cp util/3rdparty/fmt/format.cc util/3rdparty/fmt/format-inl.h "$DST/poly/util/3rdparty/fmt/"
cp util/3rdparty/fmt/LICENSE.rst "$DST/poly/LICENSE-fmt-MIT.rst"
cp LICENSE "$DST/poly/LICENSE-tracker-ce-MIT-clone-restriction"
cp licenses/LICENSE-OpenTracker-Apache-2.0.txt "$DST/poly/LICENSE-OpenTracker-Apache-2.0"
cp "$OS/licenses/LICENSE-OpenTracker-synths-MIT.txt" "$DST/poly/LICENSE-OpenTracker-synths-MIT"
cp util/3rdparty/tiny/LICENSE "$DST/poly/LICENSE-Boost-1.0"
# Local overlay, see the header of scripts/shim.patch
patch -p1 -d "$DST/poly" --no-backup-if-mismatch -s < "$HERE/scripts/shim.patch"

json_list() { first=1; printf '['; for x in "$@"; do [ $first = 1 ] || printf ', '; first=0; printf '"%s"' "$x"; done; printf ']'; }
SRCLIST=""; for f in $SO_ALL; do SRCLIST="$SRCLIST $f"; done
cat > "$DST/FIRMWARE.json" <<J
{
  "name": "tracker-ff",
  "tag": "$TAG",
  "version": "$VERSION",
  "commit": "$COMMIT",
  "tagObject": "$TAGOBJ",
  "rc": $(if [ -n "$RC_COMMIT" ]; then printf '{"commit": "%s", "branch": "%s"}' "$COMMIT" "$RC_BRANCH"; else printf null; fi),
  "commitDate": "$COMMIT_DATE",
  "label": "tracker-ff $VERSION$([ -n "$RC_COMMIT" ] && printf ' RC')",
  "engines": $(json_list $ALL),
  "builtinEngines": $(json_list $BUILTIN),
  "defaultEngines": $(json_list $DEFAULT_SET),
  "releaseEngines": $(json_list $RELEASE),
  "notInRelease": [],
  "unlisted": [$(first=1; echo "$ROWS" | awk '$6 == 0' | sort -k4 -n | while read -r n i r st pa l; do [ $first = 1 ] || printf ', '; first=0; printf '{"name": "%s", "id": "%s", "stored": %s, "patchEngine": %s, "typeId": %s}' "$n" "$i" "$st" "$pa" "$pa"; done)],
  "modules": {
    "repo": "$OS_REPO_NAME",
    "tag": "$OS_TAG",
    "commit": "$OS_COMMIT",
    "engines": $(json_list $OS_ENGINES),
    "files": $(json_list $OS_SRCS),
    "sdkDrift": $(json_list $SDK_DRIFT)
  },
  "private": {
    "repo": "ff-engines",
    "tag": "$PRIV_TAG",
    "commit": "$PRIV_COMMIT",
    "override": $(if [ -n "$PLK_OVR" ]; then set -- $PLK_OVR; printf '{"engine": "PLK", "commit": "%s", "version": "%s", "wasm_sha256": "%s", "plg_sha256": "%s"}' "$1" "$2" "$3" "${4:-}"; else printf null; fi),
    "engines": $(json_list $PRIV_ENGINES),
    "files": $(json_list $PRIV_FILES)
  },
  "sources": $(json_list $SRCLIST)
}
J
OVR_LINE=""
if [ -n "$PLK_OVR" ]; then set -- $PLK_OVR
  OVR_LINE="- override: PLK (pluck.wasm and pluck.json of the engines set) is not the one of the tag, it is PLK $2 built from ff-engines commit $1, the PLK of the tracker-ff $VERSION release zip (pluck.plg sha256 $4). Every other file of the set is the tag's
"
fi
if [ -n "$RC_COMMIT" ]; then
  PIN_LINE="- PRE-RELEASE pin (rc): commit $COMMIT of branch $RC_BRANCH ($COMMIT_DATE), not a release tag. Not for a release or the public site: the release paths refuse it"
else
  PIN_LINE="- tag: $TAG (tag object $TAGOBJ)
- commit: $COMMIT ($COMMIT_DATE)"
fi
cat > "$DST/PROVENANCE.md" <<P
# Vendored sources

Copied verbatim by scripts/vendor.sh, read with git archive from the release tag of tracker-ff (or a pre-release commit, marked rc below) and from
the module repository tag that the firmware pins in engines/external.lock.json (never from a working tree).
From tracker-ff 1.4.0 on, the firmware tree builds in five engines (ACD FAT VAP WTFM PERC). CHIP and the ten OpenTracker 3.x module engines are card
plugins whose source is in $OS_REPO_NAME: their engine tables and DSP (synth-open/engine_<id>.cpp, synth-open/chip_voice.cpp, synth-open/ot-synths/)
come from that repository at the pinned commit and are compiled into the editor's host. vendor.sh checks that the SDK files that repository vendors
equal the firmware's.
The sources of PHZ, PLK and ALCO are not copied: they are our own and not published. They run as runtime wasm modules (modules.lock.json).
The only edits are the hunks of scripts/shim.patch (applied after the copy, header of that file): the held-note registry
(SynthParams::held) with Poly 1 note priority and two EngineDef fields for it (A-Type), the shim voice records lifted from 4 to 8
(open::kEditorMaxVoices, a computer-only preview, the firmware cap stays in EngineDef::maxVoices) and open::voicesHeld(). The CHIP voice storage
of a 64 bit host needs no edit from 1.4.0 on (ChiptuneSynthVoice.h sizes it off __arm__). Everything else is byte for byte the source. vendor/FIRMWARE.json is generated (pin, commit, engine set, the sources to compile).
vendor/ot3 holds only the OpenTracker module manifests (module.toml, flash and CPU budgets), see vendor/ot3/PROVENANCE.md.
Licence of the tracker-ce parts: upstream (polyend/tracker-ce) replaced PolyForm Noncommercial 1.0.0 with Polyend additional permissions by the MIT License with a Wholesale Commercial
Clone Restriction on 2026-11-03 (commit 9cc7aae). tracker-ff carries the new text from 1.1.0 on, vendor/poly/LICENSE-tracker-ce-MIT-clone-restriction is that LICENSE file byte for byte.

- firmware: tracker-ff $VERSION
$PIN_LINE
- built into the firmware: $BUILTIN
- plugin engines: $EXT${UNLISTED:+ $UNLISTED}
- plugin engines that engine_list.h does not list (added at run time with the numbers of engines/engines.json): ${UNLISTED:-none}
- release image: $RELEASE
- module engines: $OS_ENGINES from $OS_REPO_NAME $OS_TAG (commit $OS_COMMIT)
- SDK files of $OS_REPO_NAME $OS_TAG (sdk/files/) that differ from the firmware's (the editor compiles against the firmware's): ${SDK_DRIFT:-none}
- closed source: $PRIV_ENGINES are runtime modules, built from ff-engines $PRIV_TAG (commit $PRIV_COMMIT). Their source is not in this repository and not copied here
$OVR_LINE
Contents of vendor/poly:

| Path | Origin | Licence |
|---|---|---|
| synth-open/*.cpp *.h (shim, codec, engine tables of the five built in) | tracker-ff synth-open | Polyend Tracker Community Edition License (MIT License with Wholesale Commercial Clone Restriction): LICENSE-tracker-ce-MIT-clone-restriction (the tag's LICENSE, unchanged) |
| synth-open/engine_{ju6,fm4,dtype,cstype,atype,ttype,eight,hand,btype,arc}.cpp | $OS_REPO_NAME $OS_TAG src/synth-open/ | MIT: LICENSE-OpenTracker-synths-MIT |
| synth-open/engine_chip.cpp, chip_voice.cpp (CHIP) | $OS_REPO_NAME $OS_TAG src/synth-open/, Polyend's open Chiptune voice (tracker-ce core/synth/engines/ChiptuneSynthVoice.cpp) restructured for the plugin, engine_chip.cpp follows its createMetadata | Polyend Tracker Community Edition License: LICENSE-tracker-ce-MIT-clone-restriction (the hosting code in engine_chip.cpp is our own, MIT, same file) |
| synth-open/chip_share.h (CHIP) | $OS_REPO_NAME $OS_TAG src/synth-open/, our own, no upstream counterpart | MIT, Copyright (c) 2026 sbialy (tracker-ff) |
| synth-open/ot/ | OpenTracker (https://github.com/sandlbn/polyend-tracker-re): 2.x commit 927b1516385e, except audio/synth_engine.h, bbd_chorus.h and the chip, fm and va DSP headers from the 3.x branch v3_fixes | Apache-2.0: LICENSE-OpenTracker-Apache-2.0, files keep their provenance line |
| synth-open/ot-synths/ | opentracker-synths (https://github.com/opentracker-fw/opentracker-synths) commit eb150a5f741b, as shipped in $OS_REPO_NAME $OS_TAG | MIT: LICENSE-OpenTracker-synths-MIT |
| (no PHZ, PLK or ALCO source) | PHZ, PLK and ALCO are runtime modules built from their own repository (ff-engines, source not published), see modules.lock.json | proprietary freeware (LICENSE.md that ships with the modules), Apache-2.0 for the VAP derived voice skeleton of PHZ |
| synth/include/PolySynth/ (headers only) | tracker-ff | as the shim |
| util/include/PolyUtil/misc.h | tracker-ff | as the shim |
| util/3rdparty/boost, tiny (header closure only) | Boost 1.80.0, tiny::optional | Boost Software License 1.0: LICENSE-Boost-1.0 |
| core/synth/engines/ChiptuneSynthVoice.h | tracker-ff, the open Chiptune engine (CHIP), the header chip_voice.cpp builds against | as the shim |
| util/3rdparty/fmt (headers and format.cc) | {fmt} as shipped in tracker-ff | MIT: LICENSE-fmt-MIT.rst |

The closed libraries synth/lib/*.a are not copied and not linked.

Copyright (c) 2020-2026 Polyend Sp. z o.o. and Polyend Tracker Community Edition Contributors (https://github.com/polyend/tracker-ce), MIT License with Wholesale Commercial Clone Restriction, text in vendor/poly/LICENSE-tracker-ce-MIT-clone-restriction
P
python3 -I "$HERE/scripts/firmware-overlay.py" "$DST/FIRMWARE.json"   # engines the pinned tag does not know yet (OXIDE), see the script
echo "vendored $(find "$DST/poly" -type f | wc -l | tr -d ' ') files from tracker-ff $VERSION ($TAG, $COMMIT) and $OS_REPO_NAME $OS_TAG"
[ -z "$RC_COMMIT" ] || echo "vendor.sh: PRE-RELEASE pin, FIRMWARE.json says rc: no release or public build takes it" >&2

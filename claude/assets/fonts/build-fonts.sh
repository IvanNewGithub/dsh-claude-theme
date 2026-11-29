#!/usr/bin/env bash
# Vendor the Google-Fonts *latin* subset of each face into the skin's assets/.
# Google serves variable fonts here (all weights share one file), so we emit a
# single @font-face per (family, style) with a weight RANGE.
# Skin CSS must reference assets by RELATIVE path — remote URLs are a hard 422.
set -euo pipefail
cd "$(dirname "$0")"
UA="Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36"
# Subset ranges as declared by Google Fonts css2 for the same families.
UR_LATIN="U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD"
UR_CYRILLIC="U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116"

# family<TAB>css2-spec
FACES=$(cat <<'EOF'
Newsreader	Newsreader:ital,opsz,wght@0,6..72,200..800;1,6..72,200..800
Inter	Inter:wght@100..900
JetBrains Mono	JetBrains+Mono:wght@100..800
EOF
)

: > fonts.generated.css
while IFS=$'\t' read -r fam spec; do
  [ -z "$fam" ] && continue
  css=".face.css"
  curl -sS -A "$UA" "https://fonts.googleapis.com/css2?family=${spec}&display=swap" -o "$css"
  # keep only the /* latin */ block(s); capture style + weight range + url
  awk -v FAM="$fam" '
    /^\/\* latin \*\/$/ { inl=1; style="normal"; weight="400"; next }
    /^\/\* / { inl=0 }
    inl && /font-style:/  { style=$0; sub(/.*font-style:[ ]*/,"",style); sub(/;.*/,"",style) }
    inl && /font-weight:/ { weight=$0; sub(/.*font-weight:[ ]*/,"",weight); sub(/;.*/,"",weight) }
    inl && /url\(/ {
      match($0, /https:\/\/[^)]+\.woff2/); url=substr($0,RSTART,RLENGTH);
      print FAM "\t" style "\t" weight "\t" url
    }
  ' "$css" | sort -u > .faces
  while IFS=$'\t' read -r family style weight url; do
    [ -z "$url" ] && continue
    slug=$(printf '%s' "$family" | tr 'A-Z ' 'a-z-')
    out="${slug}-${style}.woff2"
    [ -f "$out" ] || curl -sS -o "$out" "$url"
    printf "@font-face{font-family:'%s';font-style:%s;font-weight:%s;font-display:swap;src:url(assets/fonts/%s) format('woff2');unicode-range:%s}\n" \
      "$family" "$style" "$weight" "$out" "$UR_LATIN" >> fonts.generated.css
  done < .faces
  rm -f "$css" .faces
done <<< "$FACES"

# JetBrains Mono also carries the Cyrillic fallback for the serif stack
# (Songti SC swaps Cyrillic Х/Ф — bug fixed by ranking JB Mono above it).
# The latin subset ships under its own unicode-range; cyrillic gets its own
# faces so every codepoint maps to exactly one @font-face (fontsource woff2s
# are the same Google-Fonts subsets).
CYR_JB=(
  "normal https://cdn.jsdelivr.net/fontsource/fonts/jetbrains-mono:vf@latest/cyrillic-wght-normal.woff2"
  "italic https://cdn.jsdelivr.net/fontsource/fonts/jetbrains-mono:vf@latest/cyrillic-wght-italic.woff2"
)
for entry in "${CYR_JB[@]}"; do
  style=${entry%% *}; url=${entry##* }
  out="jetbrains-mono-cyrillic-${style}.woff2"
  [ -f "$out" ] || curl -sS -o "$out" "$url"
  printf "@font-face{font-family:'JetBrains Mono';font-style:%s;font-weight:100 800;font-display:swap;src:url(assets/fonts/%s) format('woff2');unicode-range:%s}\n" \
    "$style" "$out" "$UR_CYRILLIC" >> fonts.generated.css
done

rm -f *.blocks *.files .faces .face.css
echo "=== vendored ==="; ls -la *.woff2 | awk '{printf "%8d  %s\n",$5,$9}'
echo "=== total ==="; du -ch *.woff2 | tail -1

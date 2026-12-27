#!/bin/sh
# Rebuild the benchmark from scratch: clone each repo (history only, no checkout), collect
# every commit since 2023 whose message mentions "flak" and that changed a Playwright spec,
# then scan the spec as it was BEFORE the fix and compare with what the maintainers changed.
set -e
cd "$(dirname "$0")"
mkdir -p data
for r in WordPress/gutenberg woocommerce/woocommerce calcom/cal.diy documenso/documenso n8n-io/n8n \
         twentyhq/twenty formbricks/formbricks immich-app/immich novuhq/novu payloadcms/payload element-hq/element-web; do
  d=$(echo $r | tr / _)
  [ -d "$d" ] || git clone -q --filter=blob:none --no-checkout "https://github.com/$r" "$d"
  python3 collect.py "$r" 60
done
node score.js ..

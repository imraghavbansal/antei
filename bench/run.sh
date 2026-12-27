#!/bin/sh
# Rebuild the benchmark: clone each repo's history (no checkout), collect commits since 2023 whose
# message mentions "flak" and that changed a Playwright spec, scan the spec as it was BEFORE the fix,
# and compare with what the maintainers changed.
set -e
cd "$(dirname "$0")"
mkdir -p data heldout
clone() { d=$(echo $1 | tr / _); [ -d "$d" ] || git clone -q --filter=blob:none --no-checkout "https://github.com/$1" "$d"; }
for r in WordPress/gutenberg woocommerce/woocommerce calcom/cal.diy documenso/documenso n8n-io/n8n \
         twentyhq/twenty formbricks/formbricks immich-app/immich novuhq/novu payloadcms/payload element-hq/element-web; do
  clone $r; BENCH_DIR=data python3 collect.py "$r" 60
done
for r in supabase/supabase appsmithorg/appsmith grafana/grafana mattermost/mattermost directus/directus; do
  clone $r; BENCH_DIR=heldout python3 collect.py "$r" 60
done
echo "== tuning set";   BENCH_DIR=data    BENCH_OUT=rows.json         node score.js ..; node codelevel.js .. data rows.json
echo "== held-out set"; BENCH_DIR=heldout BENCH_OUT=rows-heldout.json node score.js ..; node codelevel.js .. heldout rows-heldout.json

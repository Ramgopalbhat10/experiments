# Foliage card bake

Renders real scanned branches (Poly Haven, CC0) into the card atlases in `assets/tex`.

1. `python3 ../fetch_polyhaven.py` downloads the scans to `tools/.cache/polyhaven`.
2. `python3 extract.py` splits the fir scans into single boughs (`tools/.cache/bake`).
3. `node bakeb.js` renders the conifer boughs in `shots.json` (needs Playwright);
   `python3 mshots.py` then `node bakeb.js shots_m.json` render the shrubs, heath and grass.
4. `python3 packb.py` and `python3 packm.py` pack colour and normal atlases plus `cards.json`.
5. `python3 taper_boughs.py` trims the boughs to a ragged, pointed outline.

The packed atlases are committed, so none of this is needed to run the game.

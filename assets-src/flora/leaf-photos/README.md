# Leaf photos (`leaf-photo`)

Single leaves cut out of ambientCG leaf sets, for the leaf-card atlas
(`public/assets/flora/leaf-cards-photo.png`, built by
`scripts/build-tree-cards.mjs`).

| Files | Source | Licence |
|---|---|---|
| `LeafSet004-*.png` | https://ambientcg.com/view?id=LeafSet004 | CC0 1.0 |
| `LeafSet005-*.png` | https://ambientcg.com/view?id=LeafSet005 | CC0 1.0 |
| `LeafSet014-*.png` | https://ambientcg.com/view?id=LeafSet014 | CC0 1.0 |
| `LeafSet024-*.png` | https://ambientcg.com/view?id=LeafSet024 | CC0 1.0 |

Made with `python3 scripts/tree-cards/extract_leaf_photos.py <set-dir> assets-src/flora/leaf-photos`
from each set's 1K-JPG download (`_Color.jpg` + `_Opacity.jpg`): each leaf
turned along +x with its stem at x = 0, 128 px long, greyscale with its mean
tone at 0.82 so the tree's own leaf colour tints it, opacity as alpha.

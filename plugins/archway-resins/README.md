# Archway Resin Profiles

Personal resin profiles, kept as a data-only built-in plugin so they survive upstream DragonFruit updates.

## ELEGOO Water Washable ABS-Like, Ceramic Grey (Mars 5 Ultra)

Exposure and layer height are the midpoints of ELEGOO's official ranges for this printer and resin, from
"ELEGOO resin settings on Mars Series & Saturn Series & Jupiter Series (official) - 20261015":

| Setting | ELEGOO range | This profile |
| --- | --- | --- |
| Layer height | 0.05 mm | 0.05 mm |
| Normal exposure | 2.8-3.2 s | 3.0 s |
| Bottom exposure | 25-30 s | 28 s |

ELEGOO's sheet gives no lift, retract or rest values for the Mars 5 Ultra (it uses a tilting vat) and no bottom
layer count. The bottom layer count (5) and transition layer count (5) follow DragonFruit's defaults.

These are starting values, not tuned ones. Print an exposure test on your own printer and adjust.

# Can a landscape stop an epidemic?

**[Open the interactive simulation](https://andrewjb541.github.io/EPISIM-demo/)** · **[Read the paper (PDF)](paper.pdf)**

Draw mountains, rivers and towns on a map, release an infection, and watch its front spread
or stop. The simulation runs the free-boundary epidemic model from my paper
*A landscape can arrest an epidemic front: exact steady states, exact stability and slow
passage in a free-boundary model with a nonnegative nonlocal boundary law* (December 2026).

## The idea

In the standard free-boundary model of an invading population (the Stefan law), terrain can
slow an epidemic front but can never stop it. In my model the front moves at

```
front speed = mu * integral of W(h - x) I(x) dx  -  chi * Psi(|r'(h)|)
```

The first term is the push of the infected population behind the front, with a nonnegative
weight W. The second is a drag from the terrain resistance r, felt only where r changes
(slopes and riverbanks). The same terrain also slows movement behind the front. On flat
ground the drag vanishes, so any arrest is caused by the landscape. The paper proves:

- exactly which arrested fronts exist (the roots of one scalar equation);
- exactly which of them are stable;
- how long a front that does get through lingers at the barrier.

## What the page runs

- **Transect panel: the paper's model.** It runs the one-dimensional model along a line you
  draw, with the paper's equations, parameters and finite-volume discretisation. On the paper's
  barrier with χ = 0.52 it arrests at h = 5.4906 (160 cells), against 5.4901 in the paper's
  Table 4.
- **Map: a 2D extension that is not in the paper.** Each point of the front obeys the same law,
  with the push computed by the 2D kernel K₀(d)/π. That kernel is chosen so that a straight
  front reduces exactly to the 1D model; on the paper's barrier the 2D front also stops at
  x = 5.5, to grid resolution. Water holds no hosts and has steep banks. Land comes in four
  types (urban, town, rural, sparse), and the chosen disease sets the host density of each:

  | land  | raccoon rabies | chronic wasting disease |
  |-------|---------------:|------------------------:|
  | urban | 1.5            | 0.15                    |
  | town  | 2.0            | 0.5                     |
  | rural | 1.0            | 1.0                     |
  | sparse| 0.7            | 1.5                     |

- **Bifurcation diagram.** For the current transect the page computes the paper's stopping function
  φ(h) (the push of the steady infection on (0, h) divided by Ψ(|r′(h)|)) and marks where it meets χ:
  filled dots are stable stops, open dots unstable. Moving χ through the bottom of a dip shows the
  fold; on the paper's barrier it is at χc = 0.4220 (paper: 0.4219).
- **Real places.** Madison and Milwaukee are built from OpenStreetMap data (see
  [data/README.md](data/README.md)). Only time is calibrated: the front speed on the host's best flat ground is set to
  40 km/yr through suburbs for raccoon rabies (Childs et al. 2000) and 1.1 km/yr through woods for
  chronic wasting disease in southern Wisconsin (Jennelle et al. 2009). Water narrower than about
  60 m is left out, since it is bridged and crossable at this scale. Everything else uses the paper's parameters, so these
  runs illustrate the mechanism on real geography and are not forecasts.

Everything runs in the browser: plain JavaScript, no build step and no dependencies.
`js/model.js` holds both models and `js/app.js` the interface.

## Run locally

```
python -m http.server 8000
```

then open http://localhost:8000.

## License

MIT, see [LICENSE](LICENSE). The paper is © Andrew Bricco. Map data in `data/` is
© OpenStreetMap contributors, available under the Open Database License (ODbL).

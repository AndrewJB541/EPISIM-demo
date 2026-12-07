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
  x = 5.5, to grid resolution. Water holds no hosts and has steep banks. Land comes in three
  population types, each of which scales transmission:
  - town: twice the baseline;
  - rural: the paper's baseline;
  - sparse: a quarter of the baseline, too low to sustain the infection on its own.

Everything runs in the browser: plain JavaScript, no build step and no dependencies.
`js/model.js` holds both models and `js/app.js` the interface.

## Run locally

```
python -m http.server 8000
```

then open http://localhost:8000.

## License

MIT, see [LICENSE](LICENSE). The paper is © Andrew Bricco.

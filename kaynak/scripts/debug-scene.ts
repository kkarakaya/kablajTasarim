import { sampleAvionics } from '../src/sampleAvionics';
import { buildScene } from '../src/route/schematic';
import { autoLayoutPositions } from '../src/route/autolayout';

const p = sampleAvionics();
for (const pass of ['önce', 'sonra']) {
  if (pass === 'sonra') for (const [id, v] of Object.entries(autoLayoutPositions(p))) p.layout.units[id] = { ...p.layout.units[id], ...v };
  const s = buildScene(p, 'harness');
  for (const u of s.unrouted) {
    const e = s.edges.find((x) => x.id === u.edgeId)!;
    const hub = s.splices.find((x) => x.spliceId === e.to.spliceId || x.spliceId === e.from.spliceId);
    console.log(pass, 'rotasız', u.from, '→', u.to, 'hub', hub?.x, hub?.y, 'span', hub?.span, JSON.stringify(e.points));
  }
}

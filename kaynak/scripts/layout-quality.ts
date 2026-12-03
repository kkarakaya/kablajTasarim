import { sampleAvionics } from '../src/sampleAvionics';
import { autoLayoutPositions, routeQuality } from '../src/route/autolayout';

const p = sampleAvionics();
console.log('önce ', JSON.stringify(routeQuality(p)), 'harness map', JSON.stringify(routeQuality(p, 'harness')));
const pos = autoLayoutPositions(p);
for (const [id, v] of Object.entries(pos)) p.layout.units[id] = { ...p.layout.units[id], ...v };
console.log('sonra', JSON.stringify(routeQuality(p)), 'harness map', JSON.stringify(routeQuality(p, 'harness')));
console.log('genel', JSON.stringify(routeQuality(p, 'general')));

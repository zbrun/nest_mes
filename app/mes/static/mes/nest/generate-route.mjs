import { readFileSync } from 'node:fs';
import { buildRoutingPlan } from './routing-plan.mjs';

const foam = JSON.parse(readFileSync(0, 'utf8'));
process.stdout.write(JSON.stringify(buildRoutingPlan(foam, false)));

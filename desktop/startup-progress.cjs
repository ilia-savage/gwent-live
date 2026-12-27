'use strict';
// Completed startup milestones, rather than a timer pretending to measure work.
const milestones = { launch: 8, storage: 20, media: 35, references: 70, server: 88, interface: 95, ready: 100 };
function startupProgress(stage) {
  return Object.hasOwn(milestones, stage) ? { stage, value: milestones[stage] } : null;
}
module.exports = { startupProgress };

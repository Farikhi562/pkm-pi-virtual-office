'use client';
// Loaded only for the High profile, so Performance/Balanced users never download the post-processing code.
import { EffectComposer, N8AO } from '@react-three/postprocessing';
export default function AO() {
  return <EffectComposer multisampling={0} enableNormalPass={false}><N8AO aoRadius={1.1} distanceFalloff={0.6} intensity={2.2} quality="medium" halfRes /></EffectComposer>;
}

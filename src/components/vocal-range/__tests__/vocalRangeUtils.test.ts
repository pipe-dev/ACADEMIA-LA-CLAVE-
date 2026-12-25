import assert from 'node:assert/strict';
import { classifyVoice, hzToNoteName } from '../vocalRangeUtils';
import { CLASSIFICATION_RANGES } from '../../../utils/vocalNotePool';

console.log('--- Running vocalRangeUtils and classifyVoice tests ---');

// 1. Canonical preset alignment tests:
// Every preset defined in CLASSIFICATION_RANGES must classify to its exact name.
for (const [name, preset] of Object.entries(CLASSIFICATION_RANGES)) {
  const gender = preset.gender === 'femenino' ? 'female' : 'male';
  const result = classifyVoice(preset.minHz, preset.maxHz, gender);
  console.log(`Preset ${name} (${preset.minHz}Hz - ${preset.maxHz}Hz, ${gender}) -> ${result.classification}`);
  assert.equal(
    result.classification,
    name,
    `Preset ${name} (${preset.minHz} - ${preset.maxHz} Hz) must classify as ${name}, got ${result.classification}`
  );
}

// 2. Female voice boundaries and edge cases
console.log('Testing female edge cases...');

// A Contralto with range 174 - 700 Hz (Fa3 - Fa5) must stay Contralto, NOT turn into Soprano
const contraltoReachingHigh = classifyVoice(174, 720, 'female');
assert.equal(contraltoReachingHigh.classification, 'Contralto', 'Contralto with strong chest tone must not become Soprano from reaching 720Hz');

// Mezzosoprano with standard range (200 - 850 Hz)
const standardMezzo = classifyVoice(200, 850, 'female');
assert.equal(standardMezzo.classification, 'Mezzosoprano', '200Hz - 850Hz female must be Mezzosoprano');

// Soprano with high floor (250 - 1000 Hz)
const highSoprano = classifyVoice(250, 1000, 'female');
assert.equal(highSoprano.classification, 'Soprano', '250Hz - 1000Hz female must be Soprano');

// Soprano who reaches 920 Hz with 210 Hz floor
const extendedSoprano = classifyVoice(210, 920, 'female');
assert.equal(extendedSoprano.classification, 'Soprano', 'Female reaching 920Hz with 210Hz floor should be Soprano');

// 3. Male voice boundaries and edge cases
console.log('Testing male edge cases...');

// Deep Bajo (75 - 340 Hz)
const deepBass = classifyVoice(75, 340, 'male');
assert.equal(deepBass.classification, 'Bajo', '75Hz - 340Hz male must be Bajo');

// Tenor with lowest note C3 (130 Hz) and highest note C5 (523 Hz)
const classicTenor = classifyVoice(130, 523, 'male');
assert.equal(classicTenor.classification, 'Tenor', 'Classic Tenor 130 - 523 Hz must be Tenor');

// Tenor with extended chest down to 115 Hz but reaching A4 (440 Hz) / B4 (493 Hz)
const highTenor = classifyVoice(115, 460, 'male');
assert.equal(highTenor.classification, 'Tenor', 'Tenor reaching 460Hz with 115Hz floor must be Tenor');

// True Baritone (105 - 390 Hz)
const pureBaritone = classifyVoice(105, 390, 'male');
assert.equal(pureBaritone.classification, 'Barítono', '105 - 390 Hz male must be Barítono');

// Inverted minHz/maxHz safety check for male and female
assert.equal(classifyVoice(340, 75, 'male').classification, 'Bajo', 'Inverted male Hz range 340..75 must normalize safely to Bajo');
assert.equal(classifyVoice(523, 130, 'male').classification, 'Tenor', 'Inverted male Hz range 523..130 must normalize safely to Tenor');
assert.equal(classifyVoice(1000, 250, 'female').classification, 'Soprano', 'Inverted female Hz range 1000..250 must normalize safely to Soprano');

// Misma nota = misma voz: recorrer cada nota de punta a punta (±45 cents) no puede cambiar el resultado
console.log('Testing note stability and coverage...');
const midiHz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);
const order = { male: ['Bajo', 'Barítono', 'Tenor'], female: ['Contralto', 'Mezzosoprano', 'Soprano'] };
for (const [gender, from, to] of [['male', 36, 76], ['female', 48, 88]] as const) {
  const seen = new Set<string>();
  const level = (lo: number, hi: number) => order[gender].indexOf(classifyVoice(midiHz(lo), midiHz(hi), gender).classification);
  for (let lo = from; lo < to - 5; lo++) {
    for (let hi = lo + 5; hi <= to; hi++) {
      const expected = level(lo, hi);
      assert.ok(expected >= 0, 'solo puede salir una de las 3 voces del género elegido');
      seen.add(order[gender][expected]);
      for (const a of [-0.45, 0.45]) for (const b of [-0.45, 0.45]) {
        assert.equal(level(lo + a, hi + b), expected, `${gender} ${lo}-${hi}: la misma nota dio otra voz`);
      }
      // Cantar más agudo nunca puede dar una voz más grave
      if (hi < to) assert.ok(level(lo, hi + 1) >= expected);
      if (lo + 1 < hi) assert.ok(level(lo + 1, hi) >= expected);
    }
  }
  assert.equal(seen.size, 3, 'las 3 voces deben poder salir');
}
assert.equal(classifyVoice(95.5, 349, 'male').classification, classifyVoice(98, 349, 'male').classification, 'Sol2-Fa4');

// 4. hzToNoteName verification
console.log('Testing hzToNoteName...');
assert.equal(hzToNoteName(130.81).fullName, 'Do3', '130.81 Hz must be Do3');
assert.equal(hzToNoteName(261.63).fullName, 'Do4', '261.63 Hz must be Do4');
assert.equal(hzToNoteName(440.00).fullName, 'La4', '440 Hz must be La4');
assert.equal(hzToNoteName(82.41).fullName, 'Mi2', '82.41 Hz must be Mi2');

console.log('All vocalRangeUtils tests passed successfully!');

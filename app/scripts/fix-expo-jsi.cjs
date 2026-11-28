// Expo #52754: Swift 6.2 rejects the pointer capture in this Expo Modules JSI release.
// The actor assertion runs synchronously while the temporary value is still allocated.
const fs = require('node:fs');
const path = require('node:path');

if (process.platform !== 'darwin') process.exit(0);

const manifest = require.resolve('expo-modules-jsi/package.json', {
  paths: [require.resolve('expo/package.json')],
});
if (require(manifest).version !== '58.0.23') process.exit(0);

const file = path.join(path.dirname(manifest),
  'apple/Sources/ExpoModulesJSI/Runtime/Values/JavaScriptObject.swift');
const source = fs.readFileSync(file, 'utf8');
const original = '        try encode(JavaScriptValue.Slot(slot), runtime)';
const patched = '        let isolatedSlot = UnsafeMutablePointer<facebook.jsi.Value>(bitPattern: valueAddress)!\n'
  + '        try encode(JavaScriptValue.Slot(isolatedSlot), runtime)';
const originalAllocation = '    nonisolated(unsafe) let slot = buffer.baseAddress!\n    expo.emplaceUndefined(slot)';
const patchedAllocation = '    let slot = buffer.baseAddress!\n    let valueAddress = UInt(bitPattern: slot)\n    expo.emplaceUndefined(slot)';

if (source.includes(patched) && source.includes(patchedAllocation)) process.exit(0);
if (source.split(original).length !== 2 || source.split(originalAllocation).length !== 2) {
  throw new Error('Expo JSI source changed. Review the Swift 6.2 compatibility fix.');
}

fs.writeFileSync(file, source.replace(originalAllocation, patchedAllocation).replace(original, patched));

// Builds the Android app. Needs the Android SDK (ANDROID_HOME) and Java 17 or newer (JAVA_HOME).
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const android = path.resolve(import.meta.dirname, '..', 'android');
const windows = process.platform === 'win32';
const gradle = path.join(android, windows ? 'gradlew.bat' : 'gradlew');
const { status } = spawnSync(windows ? `"${gradle}"` : gradle, ['--console=plain', 'assembleRelease'], { cwd: android, stdio: 'inherit', shell: windows });
if (status === 0) console.log('android/app/build/outputs/apk/release');
process.exit(status ?? 1);

// Public settings. The Firebase key only names the project; the database rules protect the data.
export const CONFIG = {
  version: '1.1.0',
  repo: 'pramodwickramanayaka/IGI-1072',
  firebase: {
    apiKey: 'AIzaSyDGF0eS5sCs57Zcf2YdvYjN4SJKLaNwLic',
    authDomain: 'igi-1072.firebaseapp.com',
    databaseURL: 'https://igi-1072-default-rtdb.asia-southeast1.firebasedatabase.app',
    projectId: 'igi-1072',
    appId: '1:284759846906:web:20034fbbbd261036c93e43',
  },
  // Relay keys, and sign-in with a username. Its code is in ../../relay/worker.js.
  server: 'https://igi-relay.wickramanayakaarunapramodh.workers.dev',
  stun: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'],
  emulator: null,
};

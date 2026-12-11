// Live family scoreboard settings.
// Paste your Firebase web app config below (Firebase console > Project settings > Your apps).
// Until it's filled in, the app still works, but scores only save on each phone.
window.SKI_FIREBASE = {
  apiKey: "AIzaSyDZU4yOWvtg3JwCrEkSHV8FBdrwWCdTujo",
  authDomain: "family-ski-trip.firebaseapp.com",
  databaseURL: "https://family-ski-trip-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "family-ski-trip",
  storageBucket: "family-ski-trip.firebasestorage.app",
  messagingSenderId: "511808458139",
  appId: "1:511808458139:web:7332ca552d374a2952a53e"
};
/* Example of what it looks like when filled in:
window.SKI_FIREBASE = {
  apiKey: "AIza...",
  authDomain: "your-project.firebaseapp.com",
  databaseURL: "https://your-project-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "your-project",
  appId: "1:123:web:abc"
};
*/
// Secret family code: keeps your scores in their own private spot in the database.
window.SKI_FAMILY_CODE = "QAxNtU0PHeqQ";

// Strava helper address (your Cloudflare Worker), e.g. "https://ski-strava.yourname.workers.dev".
// Leave as null until it's set up; the Ski stats card stays hidden.
window.SKI_STRAVA_URL = "https://ski-strava.ianmylesuk.workers.dev";

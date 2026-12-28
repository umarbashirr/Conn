import { useEffect } from 'react';
import { StatusBar } from 'expo-status-bar';
import { AppState, Platform, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { connectLive, pauseLive, resumeLive } from './src/conn-live';
import { startLinkExtras } from './src/link-extras';
import { listenForPairLinks } from './src/pair-link';
import { openTapped, startWatch } from './src/watch';
import { Shell } from './src/screens/Shell';
import { useScheme, zinc } from './src/theme/zinc';
import { startUpdateChecks } from './src/update';

// Dev only, on web, with ?fixtures=1: the prototype's sample data instead
// of a computer (src/fixtures.ts). A release build never takes this path.
const FIXTURES = __DEV__
  && Platform.OS === 'web'
  && typeof location !== 'undefined'
  && new URLSearchParams(location.search).has('fixtures');

if (FIXTURES) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  (require('./src/fixtures') as typeof import('./src/fixtures')).startFixtures();
} else {
  startLinkExtras();
  startWatch();
}

export default function App() {
  // Style sheets rebuild per scheme, so the tree renders again when it flips.
  const scheme = useScheme();
  useEffect(() => {
    if (FIXTURES) return undefined;
    connectLive();
    // The app may have been running with no screen, and this is one.
    if (AppState.currentState === 'active') resumeLive();
    openTapped();
    const unlisten = listenForPairLinks();
    const noChecks = startUpdateChecks();
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        resumeLive();
        openTapped();
      } else if (next === 'background') pauseLive();
    });
    return () => {
      unlisten();
      noChecks();
      sub.remove();
    };
  }, []);
  return (
    <SafeAreaProvider>
      <StatusBar style={scheme === 'light' ? 'dark' : 'light'} />
      <View style={{ flex: 1, backgroundColor: zinc.ground }}>
        <Shell />
      </View>
    </SafeAreaProvider>
  );
}

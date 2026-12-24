import { Alert, Linking } from 'react-native';
import { adoptTicket, ticketPlaces } from './conn-live';

/* A conn://gate link opened from outside the app. Any web page, message or
   app can open one, so it only asks: the phone stays with the computer it has
   unless the person says to pair with the one the link names. */

function ask(raw: string | null | undefined): void {
  const places = raw ? ticketPlaces(raw) : null;
  if (!raw || !places) return;
  const through = places.server ? `\n\nWhen it is away, through the server:\n${places.server}` : '';
  Alert.alert(
    'Pair with this computer?',
    `A link wants to connect this phone to:\n${places.computer}${through}\n\nThat computer will get the messages and photos you send. Pair only if you opened this link from Conn on your own computer.`,
    [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Pair', onPress: () => { void adoptTicket(raw); } },
    ],
    { cancelable: true },
  );
}

export function listenForPairLinks(): () => void {
  void Linking.getInitialURL().then(ask);
  const links = Linking.addEventListener('url', ({ url }) => ask(url));
  return () => links.remove();
}

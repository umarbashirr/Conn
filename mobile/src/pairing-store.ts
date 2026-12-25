import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';

// The pairing holds the token that opens the computer, so it is kept in the
// phone's keystore and never goes to another phone in a backup. The web build
// has no keystore and keeps it where 0.4.0 did.
const KEY = 'conn.phone.ticket';
const OPTIONS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

export async function savePairing(ticket: string): Promise<void> {
  if (!(await SecureStore.isAvailableAsync())) return AsyncStorage.setItem(KEY, ticket);
  await SecureStore.setItemAsync(KEY, ticket, OPTIONS);
  await AsyncStorage.removeItem(KEY);
}

// A pairing in the old place was put there by 0.4.0 or earlier, so it is the
// newest one: every save here empties that place.
export async function loadPairing(): Promise<string | null> {
  const old = await AsyncStorage.getItem(KEY);
  if (old !== null) {
    // A keystore that will not take it leaves it where it was, still paired.
    await savePairing(old).catch(() => {});
    return old;
  }
  if (!(await SecureStore.isAvailableAsync())) return null;
  // It rejects when the keystore cannot open the value: scan again, then.
  return SecureStore.getItemAsync(KEY, OPTIONS).catch(() => null);
}

export async function clearPairing(): Promise<void> {
  await AsyncStorage.removeItem(KEY);
  if (await SecureStore.isAvailableAsync()) await SecureStore.deleteItemAsync(KEY, OPTIONS);
}

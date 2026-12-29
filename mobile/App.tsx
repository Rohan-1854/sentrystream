import * as SecureStore from 'expo-secure-store';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { AlertsScreen } from './src/AlertsScreen';
import { LoginScreen } from './src/LoginScreen';
import { Session } from './src/session';
import { colors } from './src/theme';

const session = new Session({
  load: () => SecureStore.getItemAsync('session'),
  save: (value) => SecureStore.setItemAsync('session', value),
  clear: () => SecureStore.deleteItemAsync('session'),
});

export default function App() {
  const [screen, setScreen] = useState<'starting' | 'login' | 'alerts'>('starting');
  useEffect(() => {
    session.onSignedOut = () => setScreen('login');
    session.restore().then((user) => setScreen(user ? 'alerts' : 'login'), () => setScreen('login'));
  }, []);
  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.app}>
        <StatusBar style="light" />
        {screen === 'starting' && <ActivityIndicator color={colors.accent} style={styles.app} />}
        {screen === 'login' && <LoginScreen session={session} onLogin={() => setScreen('alerts')} />}
        {screen === 'alerts' && <AlertsScreen session={session} onLogout={() => { void session.logout(); setScreen('login'); }} />}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({ app: { flex: 1, backgroundColor: colors.background } });

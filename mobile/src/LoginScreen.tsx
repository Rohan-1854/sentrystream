import { useState } from 'react';
import { KeyboardAvoidingView, Pressable, StyleSheet, Text, TextInput } from 'react-native';
import { ApiError, type Session } from './session';
import { colors } from './theme';

export function LoginScreen({ session, onLogin }: { session: Session; onLogin: () => void }) {
  const [server, setServer] = useState(process.env.EXPO_PUBLIC_SERVER ?? '');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true); setError('');
    try { await session.login(server, username.trim(), password); onLogin(); }
    catch (e) {
      setError(e instanceof ApiError ? e.message : 'Cannot reach the server. Check the address, and that the phone is on the same Wi-Fi.');
      setBusy(false);
    }
  };
  const field = { style: styles.input, placeholderTextColor: colors.soft, autoCapitalize: 'none' as const, autoCorrect: false };
  return (
    <KeyboardAvoidingView behavior="padding" style={styles.form}>
      <Text accessibilityRole="header" style={styles.title}>SentryStream</Text>
      <Text style={styles.label}>Server address</Text>
      <TextInput {...field} accessibilityLabel="Server address" value={server} onChangeText={setServer} placeholder="192.168.1.10:3000" keyboardType="url" />
      <Text style={styles.label}>Username</Text>
      <TextInput {...field} accessibilityLabel="Username" value={username} onChangeText={setUsername} autoComplete="username" />
      <Text style={styles.label}>Password</Text>
      <TextInput {...field} accessibilityLabel="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" onSubmitEditing={() => void submit()} />
      {error !== '' && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      <Pressable accessibilityRole="button" disabled={busy || !server || !username || !password} onPress={() => void submit()} style={({ pressed }) => [styles.button, (pressed || busy) && { opacity: 0.6 }]}>
        <Text style={styles.buttonText}>{busy ? 'Logging in…' : 'Log in'}</Text>
      </Pressable>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  form: { flex: 1, justifyContent: 'center', padding: 24, gap: 8 },
  title: { color: colors.text, fontSize: 28, fontWeight: '700', marginBottom: 16 }, label: { color: colors.soft },
  input: { minHeight: 48, borderWidth: 1, borderColor: colors.line, borderRadius: 6, paddingHorizontal: 12, color: colors.text, backgroundColor: colors.panel, marginBottom: 8 },
  button: { minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 6, backgroundColor: colors.accent, marginTop: 8 },
  buttonText: { color: '#0b2421', fontWeight: '700', fontSize: 16 }, error: { color: colors.serious },
});

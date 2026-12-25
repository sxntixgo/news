import { Redirect } from 'expo-router';

/**
 * Where the router lands for a `betternews://auth?…` link. The ones this app asked for are taken by
 * the sign-in browser (`openAuthSessionAsync`), so any that gets here was not: its code is never read.
 */
export default function UnsolicitedAuthLink() {
  return <Redirect href="/" />;
}

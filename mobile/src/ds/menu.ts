import { ActionSheetIOS, Alert, Platform } from 'react-native';

export interface MenuItem {
  text: string;
  destructive?: boolean;
  onPress: () => void;
}

/** The system's own menu, with Cancel. */
export function showMenu(title: string, items: MenuItem[]): void {
  if (Platform.OS !== 'ios') {
    Alert.alert(title, undefined, [...items.map(({ text, onPress }) => ({ text, onPress })), { text: 'Cancel', style: 'cancel' }]);
    return;
  }
  const destructiveButtonIndex = items.flatMap((item, i) => (item.destructive ? [i] : []));
  ActionSheetIOS.showActionSheetWithOptions(
    { title, options: [...items.map((i) => i.text), 'Cancel'], cancelButtonIndex: items.length, destructiveButtonIndex },
    (index) => items[index]?.onPress(),
  );
}

/** The system's question before something that cannot be taken back. */
export function confirm(title: string, message: string, action: string, onConfirm: () => void, destructive = true): void {
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: action, style: destructive ? 'destructive' : 'default', onPress: onConfirm },
  ]);
}

import { Ionicons } from '@expo/vector-icons';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Svg, { Path, Rect, Text as SvgText } from 'react-native-svg';
import { encode } from 'uqr';

// What a member's QR code holds: their Member ID and nothing else, so any
// scanner (a phone camera, the web Attendance Scanner) reads back exactly
// the ID. Same encoding as the web app (web/src/lib/qr.js): error
// correction "M", a quiet border around the code.
export function memberQrValue(member) {
  return String(member?.MemberIDNo ?? '').trim();
}

const CAPTION = 9; // module rows under the code that hold the ID and name

function qrPath(text) {
  const { data, size } = encode(text, { ecc: 'M', border: 3 });
  let path = '';
  data.forEach((row, y) => row.forEach((on, x) => {
    if (on) path += `M${x} ${y}h1v1h-1z`;
  }));
  return { path, size };
}

const fileSafe = (text) => text.replace(/[^\w-]+/g, '-') || 'member';

// The member's QR code with their ID and name under it, and a button to
// save or send it as a PNG (the share sheet offers Save Image, Photos, chat apps).
export default function MemberQr({ member }) {
  const memberId = memberQrValue(member);
  const name = [member?.Lastname, member?.Firstname].map((part) => String(part ?? '').trim()).filter(Boolean).join(', ');
  const qr = useMemo(() => (memberId ? qrPath(memberId) : null), [memberId]);
  const svgRef = useRef(null);
  const [isSaving, setIsSaving] = useState(false);

  if (!qr) return null;
  const { path, size } = qr;
  const height = size + CAPTION;

  const save = async () => {
    if (isSaving) return;
    setIsSaving(true);
    try {
      if (Platform.OS === 'web') {
        // The web build has no file system: download the drawing as an SVG.
        const markup = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml' }));
        link.download = `qr-${fileSafe(memberId)}.svg`;
        link.click();
        URL.revokeObjectURL(link.href);
        return;
      }
      const base64 = await new Promise((resolve) => svgRef.current.toDataURL(resolve, { width: 1024, height: Math.round((1024 * height) / size) }));
      const file = new File(Paths.cache, `qr-${fileSafe(memberId)}.png`);
      file.create({ overwrite: true });
      file.write(String(base64).replace(/^data:image\/png;base64,/, ''), { encoding: 'base64' });
      if (!(await Sharing.isAvailableAsync())) {
        Alert.alert('Cannot Share', 'Sharing is not available on this device. Take a screenshot of the QR code instead.');
        return;
      }
      await Sharing.shareAsync(file.uri, { mimeType: 'image/png', UTI: 'public.png', dialogTitle: 'Save My QR Code' });
    } catch (err) {
      console.error('Error saving QR code:', err?.message);
      Alert.alert('Could Not Save', 'The QR code could not be saved. Take a screenshot of it instead.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <View style={styles.card}>
      <View style={[styles.qrBox, { aspectRatio: size / height }]} accessible accessibilityRole="image" accessibilityLabel={`QR code for Member ID ${memberId}`}>
        <Svg ref={svgRef} width="100%" height="100%" viewBox={`0 0 ${size} ${height}`} shapeRendering="crispEdges">
          <Rect width={size} height={height} fill="#fff" />
          <Path d={path} fill="#000" />
          <SvgText x={size / 2} y={size + 2.6} fontSize={3.6} fontWeight="bold" fill="#000" textAnchor="middle">{memberId}</SvgText>
          {name ? <SvgText x={size / 2} y={size + 6.4} fontSize={2.8} fill="#334155" textAnchor="middle">{name.length > 34 ? `${name.slice(0, 33)}…` : name}</SvgText> : null}
        </Svg>
      </View>
      <Text style={styles.title}>My Member QR Code</Text>
      <Text style={styles.hint}>Scanning it gives your Member ID. Show it at activities to be marked present, or save it to your phone.</Text>
      <TouchableOpacity style={styles.button} onPress={save} disabled={isSaving} accessibilityRole="button">
        {isSaving ? <ActivityIndicator size="small" color="#002060" /> : <Ionicons name="download-outline" size={16} color="#002060" />}
        <Text style={styles.buttonText}>{isSaving ? 'Saving…' : 'Save QR Code'}</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { alignItems: 'center', padding: 16, marginTop: 16, borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 12, backgroundColor: '#f8fafc' },
  qrBox: { width: 220, backgroundColor: '#fff', borderRadius: 10, overflow: 'hidden' },
  title: { marginTop: 12, fontSize: 15, fontWeight: '800', color: '#0f172a' },
  hint: { marginTop: 4, fontSize: 12, color: '#64748b', textAlign: 'center' },
  button: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 12, paddingVertical: 9, paddingHorizontal: 16, borderRadius: 8, borderWidth: 1, borderColor: '#cbd5e1', backgroundColor: '#fff' },
  buttonText: { fontSize: 13, fontWeight: '700', color: '#002060' },
});

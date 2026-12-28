import { Box, Heading, Text } from "@chakra-ui/react";
import { DATE_A, DATE_B, TWO } from "../campaign.js";
import { CLASSES, FLAGS } from "../label/classes.js";

const [A, B] = [DATE_A.label, DATE_B.label];
const ROWS: [string, string][] = [
  ...CLASSES.filter((c) => c.k || c.k2).map((c): [string, string] => (TWO
    ? [`${c.k} / ${c.k2}`, `${c.name}: ${c.k} for ${A}, ${c.k2} for ${B}`] : [c.k, c.name])),
  ...FLAGS.map((f): [string, string] => [f.k, `${f.label}: ${f.tip}`]),
  ["1 / 2 / 3", "confidence (required to save, except for cannot interpret)"],
  ["Enter", "save the selection; or, while a shape is open, label its cells"],
  ["Ctrl+Enter", "save from inside the notes box"],
  ["Click", "select the 10 m cell, and do what the tool does (a query, a classifier example)"],
  ["O", "point samples: every click selects one 10 m cell, and the tool stays on. O or Esc ends it"],
  ["P", "draw a polygon: click the vertices; Enter or double-click closes, Backspace drops the last one, Esc cancels"],
  ["Box", "on the toolbar: drag its edges to size it, its inside to move it. Enter labels its cells"],
  ["Paint", "on the toolbar: the left button paints 10 m cells, the right erases, the middle pans. Ctrl+= and Ctrl+- size the brush, Backspace undoes a stroke"],
  ["Shapes and models", "with Clusters, Classifier or Change on screen, or model-map classes picked, a shape labels only the cells they show inside it"],
  ["Shift+click", "Classifier: a negative example. Clusters: pick or unpick that cluster. Otherwise: pick or unpick the model map's class there"],
  ["Alt+click", "the 10 m cell under a saved polygon, not the polygon"],
  ["← / →", "previous / next area in the strip at the bottom"],
  ["Shift+← / Shift+→", "previous / next saved label"],
  ["Y", "mark this area as checked, whether or not it needed a label. Again to clear"],
  ["Backspace", "back to the cell you were on before"],
  ["Delete", "delete the selected saved label (asks first)"],
  [TWO ? "V / B" : "V", TWO ? `show the ${A} / ${B} imagery` : `show the ${A} imagery`],
  ["Space", "hide everything but the imagery and the saved labels; again to bring it back. Hold it to peek"],
  ["L", "hide or show the labels only"],
  ["Esc", "back to the hand tool, or close this help"],
  ["?", "this help"],
];

export function HelpOverlay({ onClose }: { onClose: () => void }) {
  return (
    <Box
      data-testid="help-overlay"
      position="absolute" inset="0" zIndex={3000} bg="blackAlpha.600"
      display="flex" alignItems="center" justifyContent="center"
      onClick={onClose}
    >
      <Box bg="var(--surface)" color="var(--ink)" borderRadius="lg" p="5" maxW="720px" maxH="85%" overflowY="auto"
        onClick={(e) => e.stopPropagation()}>
        <Heading size="md" mb="3">Keyboard shortcuts</Heading>
        <Text fontSize="xs" color="var(--muted)" mb="3">
          Keys are ignored while you are typing in a box.
        </Text>
        <Box as="table" fontSize="sm" width="100%">
          <tbody>
            {ROWS.map(([k, d]) => (
              <tr key={k}>
                <Box as="td" pr="3" py="0.5" whiteSpace="nowrap" fontFamily="mono" fontWeight="bold" verticalAlign="top">{k}</Box>
                <Box as="td" py="0.5">{d}</Box>
              </tr>
            ))}
          </tbody>
        </Box>
        <Text fontSize="xs" color="var(--muted)" mt="3">Esc or click outside to close.</Text>
      </Box>
    </Box>
  );
}

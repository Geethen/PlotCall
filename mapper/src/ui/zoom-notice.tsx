import { Box } from "@chakra-ui/react";

/**
 * Why the AlphaEarth overlay is blank when zoomed out: a slim pill at the top of the map, out of the way of the map
 * centre and of clicks (it is shown only while the overlay is on).
 */
export function ZoomNotice() {
  return (
    <Box position="absolute" top="64px" left="50%" transform="translateX(-50%)" pointerEvents="none" zIndex={2}
      bg="var(--surface)" color="var(--muted)" fontSize="xs" px="3" py="1" borderRadius="full" boxShadow="sm"
      data-testid="zoom-notice">
      AlphaEarth overlay: zoom in to see it
    </Box>
  );
}

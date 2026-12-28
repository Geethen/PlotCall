import { Box, chakra, Heading } from "@chakra-ui/react";
import type { ReactNode } from "react";
import { useState } from "react";

/**
 * Floating, collapsible panel anchored to a corner of the map. Reduced from
 * deck.gl-raster's examples/_shared ControlPanel (no docs/GitHub footer).
 */
export function Panel({
  title,
  side,
  width = "350px",
  defaultOpen = true,
  testId,
  children,
}: {
  title: ReactNode;
  side: "left" | "right";
  width?: string;
  defaultOpen?: boolean;
  testId?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Box
      data-testid={testId}
      position="absolute"
      top="20px"
      {...(side === "left" ? { left: "20px" } : { right: "20px" })}
      width={width}
      maxHeight="calc(100% - 40px)"
      overflowY="auto"
      overflowX="hidden"
      bg="white"
      color="gray.800"
      borderRadius="lg"
      boxShadow="0 2px 8px rgba(0, 0, 0, 0.1)"
      p="4"
      pointerEvents="auto"
      zIndex={1000}
    >
      <chakra.button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        display="flex"
        alignItems="center"
        justifyContent="space-between"
        width="100%"
        textAlign="left"
        cursor="pointer"
        userSelect="none"
        bg="transparent"
        border="none"
        p="0"
        m="0"
      >
        <Heading as="h2" size="md">
          {title}
        </Heading>
        <chakra.span
          fontSize="xs"
          transition="transform 0.2s"
          transform={open ? "rotate(0deg)" : "rotate(-90deg)"}
        >
          ▼
        </chakra.span>
      </chakra.button>
      {open ? (
        <Box mt="3" fontSize="sm">
          {children}
        </Box>
      ) : null}
    </Box>
  );
}

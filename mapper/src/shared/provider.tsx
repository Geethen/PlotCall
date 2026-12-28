import { ChakraProvider } from "@chakra-ui/react";
import type { ReactNode } from "react";
import { system } from "./theme.js";

/** Wraps the app with the Chakra theme (copied from deck.gl-raster's examples/_shared). */
export function ExampleProvider({ children }: { children: ReactNode }) {
  return <ChakraProvider value={system}>{children}</ChakraProvider>;
}

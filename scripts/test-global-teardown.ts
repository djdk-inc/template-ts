import { removeRunTmp } from "./run-tmp";

export default function globalTeardown(): void {
  removeRunTmp();
}

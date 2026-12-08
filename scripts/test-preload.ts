import { createRunTmp, removeRunTmp } from "./run-tmp";

createRunTmp();
process.on("exit", removeRunTmp);

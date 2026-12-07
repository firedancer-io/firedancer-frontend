import { Flex } from "@radix-ui/themes";
import clsx from "clsx";
import { memo, useState } from "react";
import styles from "./logo.module.css";
import fdLogo from "../../assets/firedancer.svg";
import { bootProgressPhaseAtom, hasAppDataAtom } from "./atoms";
import { useAtomValue } from "jotai";

export const MLogo = memo(function Logo() {
  const hasPhase = useAtomValue(bootProgressPhaseAtom) != null;
  const hasAppData = useAtomValue(hasAppDataAtom);
  const [showInitialLogo, setShowInitialLogo] = useState(true);

  if (hasPhase && hasAppData && showInitialLogo) {
    setShowInitialLogo(false);
  }

  return (
    <Flex
      className={clsx(styles.logoContainer, {
        [styles.hidden]: !showInitialLogo,
      })}
    >
      <img src={fdLogo} alt="fd" />
    </Flex>
  );
});

"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export const GuestSessionExpiry = ({
  remainingMs,
}: {
  remainingMs: number;
}) => {
  const router = useRouter();

  useEffect(() => {
    const timeout = setTimeout(() => router.refresh(), remainingMs);

    return () => clearTimeout(timeout);
  }, [remainingMs, router]);

  return null;
};

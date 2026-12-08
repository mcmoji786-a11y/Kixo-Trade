"use client";
/* The 3D Launch Field loads after the page (three.js stays out of the first load), and
   only in the browser (WebGL). */
import dynamic from "next/dynamic";

export const LaunchFieldLazy = dynamic(() => import("./launch-field"), { ssr: false, loading: () => null });

// Daylight for React Native. import { theme } from "./theme.native"; const t = theme("todo", useColorScheme());
const neutral = {
  "light": {
    "ground": "#E9EEF6",
    "surface": "#FFFFFF",
    "raised": "#F1F4F9",
    "hover": "#E4EAF3",
    "track": "#DDE4EE",
    "selected": "#FFFFFF",
    "line": "#DDE4EE",
    "lineStrong": "#66728A",
    "text": "#151A23",
    "textMuted": "#556074",
    "scrim": "rgba(16,22,34,.42)",
    "error": "#C3261C",
    "errorSoft": "#FBEAE8",
    "warning": "#8A5200",
    "warningSoft": "#FBF0DC",
    "success": "#177A41",
    "successSoft": "#E3F3E9",
    "dangerFill": "#C3261C",
    "dangerOn": "#FFFFFF",
    "chart1": "#1F6BFF",
    "chart2": "#7A9B0C",
    "chart3": "#A52A36",
    "chart4": "#1A95DA",
    "chartOther": "#7D889C",
    "chartGrid": "#DDE4EE",
    "heatText": "#151A23",
    "heatTextFull": "#FFFFFF"
  },
  "dark": {
    "ground": "#10141C",
    "surface": "#1B212D",
    "raised": "#283040",
    "hover": "#323C4F",
    "track": "#252D3C",
    "selected": "#303A4C",
    "line": "#323B4D",
    "lineStrong": "#8E99AE",
    "text": "#EEF2F8",
    "textMuted": "#A6B0C2",
    "scrim": "rgba(4,6,10,.62)",
    "error": "#FF8F86",
    "errorSoft": "#3A2529",
    "warning": "#F5B83D",
    "warningSoft": "#38301F",
    "success": "#5FD48F",
    "successSoft": "#1D3530",
    "dangerFill": "#C3261C",
    "dangerOn": "#FFFFFF",
    "chart1": "#3D82FF",
    "chart2": "#86A516",
    "chart3": "#D4555D",
    "chart4": "#1A9FE0",
    "chartOther": "#8592A9",
    "chartGrid": "#323B4D",
    "heatText": "#FFFFFF",
    "heatTextFull": "#FFFFFF"
  }
};

const accents = {
  "home": {
    "light": {
      "accentIcon": "#00776F",
      "accent": "#00776F",
      "accentFill": "#00776F",
      "accentHover": "#006962",
      "accentOn": "#FFFFFF",
      "accentText": "#00766E",
      "accentSoft": "#E0EFEE",
      "accentBorder": "#00776F",
      "accentFocus": "#00776F",
      "accentHeat1": "#F2F8F8",
      "accentHeat2": "#D4E8E7",
      "accentHeat3": "#ADD3D1",
      "accentHeat4": "#80BBB7",
      "accentHeat5": "#00776F"
    },
    "dark": {
      "accentIcon": "#00837B",
      "accent": "#4FD1C7",
      "accentFill": "#00837B",
      "accentHover": "#00736C",
      "accentOn": "#FFFFFF",
      "accentText": "#4FD1C7",
      "accentSoft": "#2E3E4E",
      "accentBorder": "#4FD1C7",
      "accentFocus": "#4FD1C7",
      "accentHeat1": "#192933",
      "accentHeat2": "#153940",
      "accentHeat3": "#104A4E",
      "accentHeat4": "#096462",
      "accentHeat5": "#00837B"
    }
  },
  "todo": {
    "light": {
      "accentIcon": "#7A9B0C",
      "accent": "#7A9B0C",
      "accentFill": "#627F00",
      "accentHover": "#567000",
      "accentOn": "#FFFFFF",
      "accentText": "#5A7400",
      "accentSoft": "#ECF0E0",
      "accentBorder": "#627F00",
      "accentFocus": "#627F00",
      "accentHeat1": "#F7F9F2",
      "accentHeat2": "#E4E9D4",
      "accentHeat3": "#CDD6AD",
      "accentHeat4": "#B0BF80",
      "accentHeat5": "#627F00"
    },
    "dark": {
      "accentIcon": "#7A9B0C",
      "accent": "#B4D043",
      "accentFill": "#627F00",
      "accentHover": "#567000",
      "accentOn": "#FFFFFF",
      "accentText": "#B4D043",
      "accentSoft": "#323D48",
      "accentBorder": "#B4D043",
      "accentFocus": "#B4D043",
      "accentHeat1": "#212929",
      "accentHeat2": "#2C3822",
      "accentHeat3": "#39481A",
      "accentHeat4": "#4B610E",
      "accentHeat5": "#627F00"
    }
  },
  "news": {
    "light": {
      "accentIcon": "#E0282E",
      "accent": "#E0282E",
      "accentFill": "#E0282E",
      "accentHover": "#C52328",
      "accentOn": "#FFFFFF",
      "accentText": "#C6001A",
      "accentSoft": "#DAE1EC",
      "accentBorder": "#E0282E",
      "accentFocus": "#E0282E",
      "accentHeat1": "#FDF4F5",
      "accentHeat2": "#FADADB",
      "accentHeat3": "#F5BABC",
      "accentHeat4": "#F09496",
      "accentHeat5": "#E0282E"
    },
    "dark": {
      "accentIcon": "#E0282E",
      "accent": "#FF8A7F",
      "accentFill": "#E0282E",
      "accentHover": "#C52328",
      "accentOn": "#FFFFFF",
      "accentText": "#FF8A7F",
      "accentSoft": "#39394A",
      "accentBorder": "#FF8A7F",
      "accentFocus": "#FF8A7F",
      "accentHeat1": "#2B222D",
      "accentHeat2": "#4A232D",
      "accentHeat3": "#6E242D",
      "accentHeat4": "#A1262E",
      "accentHeat5": "#E0282E"
    }
  },
  "books": {
    "light": {
      "accentIcon": "#1A95DA",
      "accent": "#1A95DA",
      "accentFill": "#007BB6",
      "accentHover": "#006CA0",
      "accentOn": "#FFFFFF",
      "accentText": "#0070A6",
      "accentSoft": "#E0EFF6",
      "accentBorder": "#007BB6",
      "accentFocus": "#007BB6",
      "accentHeat1": "#F2F8FB",
      "accentHeat2": "#D4E9F3",
      "accentHeat3": "#ADD5E8",
      "accentHeat4": "#80BDDA",
      "accentHeat5": "#007BB6"
    },
    "dark": {
      "accentIcon": "#1A95DA",
      "accent": "#6CC6F7",
      "accentFill": "#007BB6",
      "accentHover": "#006CA0",
      "accentOn": "#FFFFFF",
      "accentText": "#6CC6F7",
      "accentSoft": "#2E3D51",
      "accentBorder": "#6CC6F7",
      "accentFocus": "#6CC6F7",
      "accentHeat1": "#192838",
      "accentHeat2": "#15374E",
      "accentHeat3": "#104767",
      "accentHeat4": "#095E8A",
      "accentHeat5": "#007BB6"
    }
  },
  "learn": {
    "light": {
      "accentIcon": "#A52A36",
      "accent": "#A52A36",
      "accentFill": "#A52A36",
      "accentHover": "#912530",
      "accentOn": "#FFFFFF",
      "accentText": "#A52A36",
      "accentSoft": "#DAE1EC",
      "accentBorder": "#A52A36",
      "accentFocus": "#A52A36",
      "accentHeat1": "#FAF4F5",
      "accentHeat2": "#F0DBDD",
      "accentHeat3": "#E2BBBF",
      "accentHeat4": "#D2949A",
      "accentHeat5": "#A52A36"
    },
    "dark": {
      "accentIcon": "#B43A45",
      "accent": "#D4555D",
      "accentFill": "#B43A45",
      "accentHover": "#9E333D",
      "accentOn": "#FFFFFF",
      "accentText": "#EEF2F8",
      "accentSoft": "#373A4C",
      "accentBorder": "#EEF2F8",
      "accentFocus": "#EEF2F8",
      "accentHeat1": "#27232F",
      "accentHeat2": "#402733",
      "accentHeat3": "#5B2C37",
      "accentHeat4": "#83323D",
      "accentHeat5": "#B43A45"
    }
  },
  "jobs": {
    "light": {
      "accentIcon": "#2B3340",
      "accent": "#2B3340",
      "accentFill": "#2B3340",
      "accentHover": "#262D38",
      "accentOn": "#FFFFFF",
      "accentText": "#2B3340",
      "accentSoft": "#DAE1EC",
      "accentBorder": "#2B3340",
      "accentFocus": "#2B3340",
      "accentHeat1": "#F4F5F5",
      "accentHeat2": "#DBDCDF",
      "accentHeat3": "#BBBEC2",
      "accentHeat4": "#9599A0",
      "accentHeat5": "#2B3340"
    },
    "dark": {
      "accentIcon": "#5D6980",
      "accent": "#C9D1DC",
      "accentFill": "#5D6980",
      "accentHover": "#525C71",
      "accentOn": "#FFFFFF",
      "accentText": "#C9D1DC",
      "accentSoft": "#323C4F",
      "accentBorder": "#C9D1DC",
      "accentFocus": "#C9D1DC",
      "accentHeat1": "#202734",
      "accentHeat2": "#2B3241",
      "accentHeat3": "#373F50",
      "accentHeat4": "#485265",
      "accentHeat5": "#5D6980"
    }
  },
  "research": {
    "light": {
      "accentIcon": "#1D3F9E",
      "accent": "#1D3F9E",
      "accentFill": "#1D3F9E",
      "accentHover": "#1A378B",
      "accentOn": "#FFFFFF",
      "accentText": "#1D3F9E",
      "accentSoft": "#D4DBED",
      "accentBorder": "#1D3F9E",
      "accentFocus": "#1D3F9E",
      "accentHeat1": "#F4F5FA",
      "accentHeat2": "#D9DEEF",
      "accentHeat3": "#B7C2E0",
      "accentHeat4": "#8E9FCE",
      "accentHeat5": "#1D3F9E"
    },
    "dark": {
      "accentIcon": "#3B58B0",
      "accent": "#9DB4FF",
      "accentFill": "#3B58B0",
      "accentHover": "#344D9B",
      "accentOn": "#FFFFFF",
      "accentText": "#9DB4FF",
      "accentSoft": "#313B51",
      "accentBorder": "#9DB4FF",
      "accentFocus": "#9DB4FF",
      "accentHeat1": "#1E2537",
      "accentHeat2": "#232E4C",
      "accentHeat3": "#283864",
      "accentHeat4": "#314686",
      "accentHeat5": "#3B58B0"
    }
  },
  "llm": {
    "light": {
      "accentIcon": "#1F6BFF",
      "accent": "#1F6BFF",
      "accentFill": "#1F6BFF",
      "accentHover": "#1B5EE0",
      "accentOn": "#FFFFFF",
      "accentText": "#0D5BEE",
      "accentSoft": "#E4EDFF",
      "accentBorder": "#1F6BFF",
      "accentFocus": "#1F6BFF",
      "accentHeat1": "#F4F8FF",
      "accentHeat2": "#D9E6FF",
      "accentHeat3": "#B7D0FF",
      "accentHeat4": "#8FB5FF",
      "accentHeat5": "#1F6BFF"
    },
    "dark": {
      "accentIcon": "#1F6BFF",
      "accent": "#8AB2FF",
      "accentFill": "#1F6BFF",
      "accentHover": "#1B5EE0",
      "accentOn": "#FFFFFF",
      "accentText": "#8AB2FF",
      "accentSoft": "#2F3C55",
      "accentBorder": "#8AB2FF",
      "accentFocus": "#8AB2FF",
      "accentHeat1": "#1B273E",
      "accentHeat2": "#1C335F",
      "accentHeat3": "#1D4085",
      "accentHeat4": "#1E53BC",
      "accentHeat5": "#1F6BFF"
    }
  }
};

export const space = {"4": 4, "8": 8, "12": 12, "16": 16, "20": 20, "24": 24, "32": 32, "40": 40, "56": 56};
export const radius = {"tag": 8, "inner": 11, "tab": 12, "control": 14, "tabs": 16, "card": 24, "panel": 28, "round": 999};
export const size = {"control": 44, "controlLarge": 52, "sidebar": 248, "phoneBar": 62};
// On iOS leave fontFamily out: the system font, SF Pro, is the match for Figtree. SF Pro looks a little wider, so sizes stay the same.
export const type = {
  "titlePage": {
    "fontSize": 34,
    "lineHeight": 40,
    "fontWeight": "700"
  },
  "titleSection": {
    "fontSize": 19,
    "lineHeight": 26,
    "fontWeight": "700"
  },
  "titleItem": {
    "fontSize": 17,
    "lineHeight": 24,
    "fontWeight": "600"
  },
  "body": {
    "fontSize": 16,
    "lineHeight": 24,
    "fontWeight": "400"
  },
  "label": {
    "fontSize": 15,
    "lineHeight": 22,
    "fontWeight": "500"
  },
  "small": {
    "fontSize": 14,
    "lineHeight": 20,
    "fontWeight": "400"
  },
  "micro": {
    "fontSize": 13,
    "lineHeight": 18,
    "fontWeight": "500"
  },
  "phoneTitle": {
    "fontSize": 30,
    "lineHeight": 36,
    "fontWeight": "700"
  },
  "phoneSection": {
    "fontSize": 20,
    "lineHeight": 26,
    "fontWeight": "700"
  },
  "phoneBody": {
    "fontSize": 17,
    "lineHeight": 24,
    "fontWeight": "400"
  },
  "phoneLabel": {
    "fontSize": 16,
    "lineHeight": 22,
    "fontWeight": "600"
  },
  "phoneSmall": {
    "fontSize": 14,
    "lineHeight": 20,
    "fontWeight": "400"
  },
  "phoneBar": {
    "fontSize": 12,
    "lineHeight": 14,
    "fontWeight": "600"
  },
  "numberLarge": {
    "fontSize": 26,
    "lineHeight": 32,
    "fontWeight": "700",
    "fontVariant": [
      "tabular-nums"
    ]
  },
  "number": {
    "fontSize": 15,
    "lineHeight": 22,
    "fontWeight": "500",
    "fontVariant": [
      "tabular-nums"
    ]
  },
  "reading": {
    "fontSize": 18,
    "lineHeight": 30,
    "fontWeight": "400"
  },
  "readingSerif": {
    "fontSize": 19,
    "lineHeight": 31,
    "fontWeight": "400"
  },
  "code": {
    "fontSize": 14,
    "lineHeight": 22,
    "fontWeight": "400"
  }
};
export const motion = { fast: 120, base: 200, slow: 320 };

export function theme(app, scheme) {
  const mode = scheme === "dark" ? "dark" : "light";
  return { mode, colors: { ...neutral[mode], ...accents[app][mode] }, space, radius, size, type, motion };
}

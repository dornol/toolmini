// tests/fixtures/jvmflags/gen.mjs 가 만든 파일 (손대지 말 것): Temurin JDK 에서 `java <옵션> -version` 을 돌린 결과
// [상태, 경고 첫 줄·오류 두 줄]. unlocked: -XX:+UnlockExperimentalVMOptions 를 앞에 넣었을 때
export type Cell = ['ok' | 'warn' | 'error', string];
export type Row = Record<8 | 11 | 17 | 21 | 25, Cell> & { unlocked?: Record<8 | 11 | 17 | 21 | 25, Cell> };
export const MATRIX_VERSIONS: string[] = ["8:1.8.0_514","11:11.0.33.1","17:17.0.21.1","21:21.0.13.1","25:25.0.5.1"];
export const MATRIX: Record<string, Row> = {
	"Xmx": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"Xms": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"Xmn": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"Xss": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:MaxRAMPercentage": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:InitialRAMPercentage": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:MinRAMPercentage": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:MaxRAM": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:MaxMetaspaceSize": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:MetaspaceSize": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:PermSize": {
		"8": [
			"warn",
			"OpenJDK 64-Bit Server VM warning: ignoring option PermSize=128m; support was removed in 8.0"
		],
		"11": [
			"warn",
			"OpenJDK 64-Bit Server VM warning: Ignoring option PermSize; support was removed in 8.0"
		],
		"17": [
			"error",
			"Unrecognized VM option 'PermSize=128m'"
		],
		"21": [
			"error",
			"Unrecognized VM option 'PermSize=128m'"
		],
		"25": [
			"error",
			"Unrecognized VM option 'PermSize=128m'"
		]
	},
	"XX:MaxPermSize": {
		"8": [
			"warn",
			"OpenJDK 64-Bit Server VM warning: ignoring option MaxPermSize=256m; support was removed in 8.0"
		],
		"11": [
			"warn",
			"OpenJDK 64-Bit Server VM warning: Ignoring option MaxPermSize; support was removed in 8.0"
		],
		"17": [
			"error",
			"Unrecognized VM option 'MaxPermSize=256m'"
		],
		"21": [
			"error",
			"Unrecognized VM option 'MaxPermSize=256m'"
		],
		"25": [
			"error",
			"Unrecognized VM option 'MaxPermSize=256m'"
		]
	},
	"XX:MaxDirectMemorySize": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:ReservedCodeCacheSize": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:CompressedClassSpaceSize": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:UseCompressedOops": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:NewRatio": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:SurvivorRatio": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:MaxTenuringThreshold": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:AlwaysPreTouch": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:UseContainerSupport": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:ActiveProcessorCount": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:UseTransparentHugePages": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:UseG1GC": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:UseParallelGC": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:UseParallelOldGC": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"error",
			"Unrecognized VM option 'UseParallelOldGC'"
		],
		"21": [
			"error",
			"Unrecognized VM option 'UseParallelOldGC'"
		],
		"25": [
			"error",
			"Unrecognized VM option 'UseParallelOldGC' Did you mean '(+/-)UseParallelGC'?"
		]
	},
	"XX:UseSerialGC": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:UseConcMarkSweepGC": {
		"8": [
			"ok",
			""
		],
		"11": [
			"warn",
			"OpenJDK 64-Bit Server VM warning: Option UseConcMarkSweepGC was deprecated in version 9.0 and will likely be removed in a future release."
		],
		"17": [
			"error",
			"Unrecognized VM option 'UseConcMarkSweepGC'"
		],
		"21": [
			"error",
			"Unrecognized VM option 'UseConcMarkSweepGC'"
		],
		"25": [
			"error",
			"Unrecognized VM option 'UseConcMarkSweepGC'"
		]
	},
	"XX:UseParNewGC": {
		"8": [
			"warn",
			"OpenJDK 64-Bit Server VM warning: Using the ParNew young collector with the Serial old collector is deprecated and will likely be removed in a future release"
		],
		"11": [
			"error",
			"Unrecognized VM option 'UseParNewGC'"
		],
		"17": [
			"error",
			"Unrecognized VM option 'UseParNewGC'"
		],
		"21": [
			"error",
			"Unrecognized VM option 'UseParNewGC'"
		],
		"25": [
			"error",
			"Unrecognized VM option 'UseParNewGC'"
		]
	},
	"XX:UseZGC": {
		"8": [
			"error",
			"Unrecognized VM option 'UseZGC'"
		],
		"11": [
			"error",
			"Error: VM option 'UseZGC' is experimental and must be enabled via -XX:+UnlockExperimentalVMOptions. Error: The unlock option must precede 'UseZGC'."
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		],
		"unlocked": {
			"8": [
				"error",
				"Unrecognized VM option 'UseZGC'"
			],
			"11": [
				"ok",
				""
			],
			"17": [
				"ok",
				""
			],
			"21": [
				"ok",
				""
			],
			"25": [
				"ok",
				""
			]
		}
	},
	"XX:ZGenerational": {
		"8": [
			"error",
			"Unrecognized VM option 'UseZGC'"
		],
		"11": [
			"error",
			"Error: VM option 'UseZGC' is experimental and must be enabled via -XX:+UnlockExperimentalVMOptions. Error: The unlock option must precede 'UseZGC'."
		],
		"17": [
			"error",
			"Unrecognized VM option 'ZGenerational'"
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"warn",
			"OpenJDK 64-Bit Server VM warning: Ignoring option ZGenerational; support was removed in 24.0"
		]
	},
	"XX:UseShenandoahGC": {
		"8": [
			"error",
			"Unrecognized VM option 'UseShenandoahGC'"
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:UseEpsilonGC": {
		"8": [
			"error",
			"Unrecognized VM option 'UseEpsilonGC'"
		],
		"11": [
			"error",
			"Error: VM option 'UseEpsilonGC' is experimental and must be enabled via -XX:+UnlockExperimentalVMOptions. Error: The unlock option must precede 'UseEpsilonGC'."
		],
		"17": [
			"error",
			"Error: VM option 'UseEpsilonGC' is experimental and must be enabled via -XX:+UnlockExperimentalVMOptions. Error: The unlock option must precede 'UseEpsilonGC'."
		],
		"21": [
			"error",
			"Error: VM option 'UseEpsilonGC' is experimental and must be enabled via -XX:+UnlockExperimentalVMOptions. Error: The unlock option must precede 'UseEpsilonGC'."
		],
		"25": [
			"error",
			"Error: VM option 'UseEpsilonGC' is experimental and must be enabled via -XX:+UnlockExperimentalVMOptions. Error: The unlock option must precede 'UseEpsilonGC'."
		],
		"unlocked": {
			"8": [
				"error",
				"Unrecognized VM option 'UseEpsilonGC'"
			],
			"11": [
				"warn",
				"[warning][gc] Consider setting -Xms equal to -Xmx to avoid resizing hiccups"
			],
			"17": [
				"warn",
				"[warning][gc,init] Consider setting -Xms equal to -Xmx to avoid resizing hiccups"
			],
			"21": [
				"ok",
				""
			],
			"25": [
				"ok",
				""
			]
		}
	},
	"XX:MaxGCPauseMillis": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:G1HeapRegionSize": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:InitiatingHeapOccupancyPercent": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:ParallelGCThreads": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:ConcGCThreads": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:CMSInitiatingOccupancyFraction": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"error",
			"Unrecognized VM option 'CMSInitiatingOccupancyFraction=70'"
		],
		"21": [
			"error",
			"Unrecognized VM option 'CMSInitiatingOccupancyFraction=70'"
		],
		"25": [
			"error",
			"Unrecognized VM option 'CMSInitiatingOccupancyFraction=70'"
		]
	},
	"XX:UseCMSInitiatingOccupancyOnly": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"error",
			"Unrecognized VM option 'UseCMSInitiatingOccupancyOnly'"
		],
		"21": [
			"error",
			"Unrecognized VM option 'UseCMSInitiatingOccupancyOnly'"
		],
		"25": [
			"error",
			"Unrecognized VM option 'UseCMSInitiatingOccupancyOnly'"
		]
	},
	"XX:CMSClassUnloadingEnabled": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"error",
			"Unrecognized VM option 'CMSClassUnloadingEnabled'"
		],
		"21": [
			"error",
			"Unrecognized VM option 'CMSClassUnloadingEnabled'"
		],
		"25": [
			"error",
			"Unrecognized VM option 'CMSClassUnloadingEnabled'"
		]
	},
	"XX:ExplicitGCInvokesConcurrent": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:DisableExplicitGC": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:UseStringDeduplication": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:ParallelRefProcEnabled": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:ScavengeBeforeFullGC": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"error",
			"Unrecognized VM option 'ScavengeBeforeFullGC'"
		]
	},
	"verbose:gc": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:PrintGC": {
		"8": [
			"ok",
			""
		],
		"11": [
			"warn",
			"[warning][gc] -XX:+PrintGC is deprecated. Will use -Xlog:gc instead."
		],
		"17": [
			"warn",
			"[warning][gc] -XX:+PrintGC is deprecated. Will use -Xlog:gc instead."
		],
		"21": [
			"warn",
			"[warning][gc] -XX:+PrintGC is deprecated. Will use -Xlog:gc instead."
		],
		"25": [
			"warn",
			"[warning][gc] -XX:+PrintGC is deprecated. Will use -Xlog:gc instead."
		]
	},
	"XX:PrintGCDetails": {
		"8": [
			"ok",
			""
		],
		"11": [
			"warn",
			"[warning][gc] -XX:+PrintGCDetails is deprecated. Will use -Xlog:gc* instead."
		],
		"17": [
			"warn",
			"[warning][gc] -XX:+PrintGCDetails is deprecated. Will use -Xlog:gc* instead."
		],
		"21": [
			"warn",
			"[warning][gc] -XX:+PrintGCDetails is deprecated. Will use -Xlog:gc* instead."
		],
		"25": [
			"warn",
			"[warning][gc] -XX:+PrintGCDetails is deprecated. Will use -Xlog:gc* instead."
		]
	},
	"XX:PrintGCDateStamps": {
		"8": [
			"ok",
			""
		],
		"11": [
			"error",
			"Unrecognized VM option 'PrintGCDateStamps'"
		],
		"17": [
			"error",
			"Unrecognized VM option 'PrintGCDateStamps'"
		],
		"21": [
			"error",
			"Unrecognized VM option 'PrintGCDateStamps'"
		],
		"25": [
			"error",
			"Unrecognized VM option 'PrintGCDateStamps'"
		]
	},
	"XX:PrintGCTimeStamps": {
		"8": [
			"ok",
			""
		],
		"11": [
			"error",
			"Unrecognized VM option 'PrintGCTimeStamps'"
		],
		"17": [
			"error",
			"Unrecognized VM option 'PrintGCTimeStamps'"
		],
		"21": [
			"error",
			"Unrecognized VM option 'PrintGCTimeStamps'"
		],
		"25": [
			"error",
			"Unrecognized VM option 'PrintGCTimeStamps'"
		]
	},
	"XX:PrintTenuringDistribution": {
		"8": [
			"ok",
			""
		],
		"11": [
			"error",
			"Unrecognized VM option 'PrintTenuringDistribution'"
		],
		"17": [
			"error",
			"Unrecognized VM option 'PrintTenuringDistribution'"
		],
		"21": [
			"error",
			"Unrecognized VM option 'PrintTenuringDistribution'"
		],
		"25": [
			"error",
			"Unrecognized VM option 'PrintTenuringDistribution'"
		]
	},
	"XX:PrintGCApplicationStoppedTime": {
		"8": [
			"ok",
			""
		],
		"11": [
			"error",
			"Unrecognized VM option 'PrintGCApplicationStoppedTime'"
		],
		"17": [
			"error",
			"Unrecognized VM option 'PrintGCApplicationStoppedTime'"
		],
		"21": [
			"error",
			"Unrecognized VM option 'PrintGCApplicationStoppedTime'"
		],
		"25": [
			"error",
			"Unrecognized VM option 'PrintGCApplicationStoppedTime'"
		]
	},
	"XX:PrintHeapAtGC": {
		"8": [
			"ok",
			""
		],
		"11": [
			"error",
			"Unrecognized VM option 'PrintHeapAtGC'"
		],
		"17": [
			"error",
			"Unrecognized VM option 'PrintHeapAtGC'"
		],
		"21": [
			"error",
			"Unrecognized VM option 'PrintHeapAtGC'"
		],
		"25": [
			"error",
			"Unrecognized VM option 'PrintHeapAtGC'"
		]
	},
	"XX:PrintAdaptiveSizePolicy": {
		"8": [
			"ok",
			""
		],
		"11": [
			"error",
			"Unrecognized VM option 'PrintAdaptiveSizePolicy'"
		],
		"17": [
			"error",
			"Unrecognized VM option 'PrintAdaptiveSizePolicy'"
		],
		"21": [
			"error",
			"Unrecognized VM option 'PrintAdaptiveSizePolicy'"
		],
		"25": [
			"error",
			"Unrecognized VM option 'PrintAdaptiveSizePolicy' Did you mean '(+/-)UseAdaptiveSizePolicy'?"
		]
	},
	"Xloggc": {
		"8": [
			"ok",
			""
		],
		"11": [
			"warn",
			"[warning][gc] -Xloggc is deprecated. Will use -Xlog:gc:/tmp/gc.log instead."
		],
		"17": [
			"warn",
			"[warning][gc] -Xloggc is deprecated. Will use -Xlog:gc:/tmp/gc.log instead."
		],
		"21": [
			"warn",
			"[warning][gc] -Xloggc is deprecated. Will use -Xlog:gc:/tmp/gc.log instead."
		],
		"25": [
			"warn",
			"[warning][gc] -Xloggc is deprecated. Will use -Xlog:gc:/tmp/gc.log instead."
		]
	},
	"XX:UseGCLogFileRotation": {
		"8": [
			"ok",
			""
		],
		"11": [
			"error",
			"Unrecognized VM option 'UseGCLogFileRotation'"
		],
		"17": [
			"error",
			"Unrecognized VM option 'UseGCLogFileRotation'"
		],
		"21": [
			"error",
			"Unrecognized VM option 'UseGCLogFileRotation'"
		],
		"25": [
			"error",
			"Unrecognized VM option 'UseGCLogFileRotation'"
		]
	},
	"XX:NumberOfGCLogFiles": {
		"8": [
			"ok",
			""
		],
		"11": [
			"error",
			"Unrecognized VM option 'NumberOfGCLogFiles=5'"
		],
		"17": [
			"error",
			"Unrecognized VM option 'NumberOfGCLogFiles=5'"
		],
		"21": [
			"error",
			"Unrecognized VM option 'NumberOfGCLogFiles=5'"
		],
		"25": [
			"error",
			"Unrecognized VM option 'NumberOfGCLogFiles=5'"
		]
	},
	"XX:GCLogFileSize": {
		"8": [
			"ok",
			""
		],
		"11": [
			"error",
			"Unrecognized VM option 'GCLogFileSize=10m'"
		],
		"17": [
			"error",
			"Unrecognized VM option 'GCLogFileSize=10m'"
		],
		"21": [
			"error",
			"Unrecognized VM option 'GCLogFileSize=10m'"
		],
		"25": [
			"error",
			"Unrecognized VM option 'GCLogFileSize=10m'"
		]
	},
	"Xlog": {
		"8": [
			"error",
			"Unrecognized option: -Xlog:gc*:file=/tmp/gc.log:time,uptime,level,tags:filecount=5,filesize=10m"
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:HeapDumpOnOutOfMemoryError": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:HeapDumpPath": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:ExitOnOutOfMemoryError": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:CrashOnOutOfMemoryError": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:OnOutOfMemoryError": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:ErrorFile": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:NativeMemoryTracking": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:FlightRecorder": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"warn",
			"OpenJDK 64-Bit Server VM warning: Option FlightRecorder was deprecated in version 13.0 and will likely be removed in a future release."
		],
		"21": [
			"warn",
			"OpenJDK 64-Bit Server VM warning: Option FlightRecorder was deprecated in version 13.0 and will likely be removed in a future release."
		],
		"25": [
			"warn",
			"OpenJDK 64-Bit Server VM warning: Option FlightRecorder was deprecated in version 13.0 and will likely be removed in a future release."
		]
	},
	"XX:StartFlightRecording": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:OmitStackTraceInFastThrow": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:PrintCommandLineFlags": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:TieredCompilation": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:TieredStopAtLevel": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:AggressiveOpts": {
		"8": [
			"ok",
			""
		],
		"11": [
			"warn",
			"OpenJDK 64-Bit Server VM warning: Option AggressiveOpts was deprecated in version 11.0 and will likely be removed in a future release."
		],
		"17": [
			"error",
			"Unrecognized VM option 'AggressiveOpts'"
		],
		"21": [
			"error",
			"Unrecognized VM option 'AggressiveOpts'"
		],
		"25": [
			"error",
			"Unrecognized VM option 'AggressiveOpts'"
		]
	},
	"XX:UseBiasedLocking": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"warn",
			"OpenJDK 64-Bit Server VM warning: Option UseBiasedLocking was deprecated in version 15.0 and will likely be removed in a future release."
		],
		"21": [
			"error",
			"Unrecognized VM option 'UseBiasedLocking'"
		],
		"25": [
			"error",
			"Unrecognized VM option 'UseBiasedLocking'"
		]
	},
	"XX:UseFastAccessorMethods": {
		"8": [
			"ok",
			""
		],
		"11": [
			"error",
			"Unrecognized VM option 'UseFastAccessorMethods'"
		],
		"17": [
			"error",
			"Unrecognized VM option 'UseFastAccessorMethods'"
		],
		"21": [
			"error",
			"Unrecognized VM option 'UseFastAccessorMethods'"
		],
		"25": [
			"error",
			"Unrecognized VM option 'UseFastAccessorMethods'"
		]
	},
	"XX:UseStringCache": {
		"8": [
			"warn",
			"OpenJDK 64-Bit Server VM warning: ignoring option UseStringCache; support was removed in 8.0"
		],
		"11": [
			"error",
			"Unrecognized VM option 'UseStringCache'"
		],
		"17": [
			"error",
			"Unrecognized VM option 'UseStringCache'"
		],
		"21": [
			"error",
			"Unrecognized VM option 'UseStringCache'"
		],
		"25": [
			"error",
			"Unrecognized VM option 'UseStringCache'"
		]
	},
	"XX:OptimizeStringConcat": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:UseCodeCacheFlushing": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"XX:UseCompressedClassPointers": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"warn",
			"OpenJDK 64-Bit Server VM warning: Option UseCompressedClassPointers was deprecated in version 25.0 and will likely be removed in a future release."
		]
	},
	"XX:UseNUMA": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"warn",
			"[warning][os] NUMA support disabled: Failed to initialize libnuma"
		]
	},
	"XX:UseAppCDS": {
		"8": [
			"error",
			"Unrecognized VM option 'UseAppCDS'"
		],
		"11": [
			"warn",
			"OpenJDK 64-Bit Server VM warning: Ignoring obsolete option UseAppCDS; AppCDS is automatically enabled"
		],
		"17": [
			"error",
			"Unrecognized VM option 'UseAppCDS'"
		],
		"21": [
			"error",
			"Unrecognized VM option 'UseAppCDS'"
		],
		"25": [
			"error",
			"Unrecognized VM option 'UseAppCDS'"
		]
	},
	"Xshare": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"Xverify": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"warn",
			"OpenJDK 64-Bit Server VM warning: Options -Xverify:none and -noverify were deprecated in JDK 13 and will likely be removed in a future release."
		],
		"21": [
			"warn",
			"OpenJDK 64-Bit Server VM warning: Options -Xverify:none and -noverify were deprecated in JDK 13 and will likely be removed in a future release."
		],
		"25": [
			"warn",
			"OpenJDK 64-Bit Server VM warning: Options -Xverify:none and -noverify were deprecated in JDK 13 and will likely be removed in a future release."
		]
	},
	"noverify": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"warn",
			"OpenJDK 64-Bit Server VM warning: Options -Xverify:none and -noverify were deprecated in JDK 13 and will likely be removed in a future release."
		],
		"21": [
			"warn",
			"OpenJDK 64-Bit Server VM warning: Options -Xverify:none and -noverify were deprecated in JDK 13 and will likely be removed in a future release."
		],
		"25": [
			"warn",
			"OpenJDK 64-Bit Server VM warning: Options -Xverify:none and -noverify were deprecated in JDK 13 and will likely be removed in a future release."
		]
	},
	"Xincgc": {
		"8": [
			"warn",
			"OpenJDK 64-Bit Server VM warning: Using incremental CMS is deprecated and will likely be removed in a future release"
		],
		"11": [
			"error",
			"Unrecognized option: -Xincgc"
		],
		"17": [
			"error",
			"Unrecognized option: -Xincgc"
		],
		"21": [
			"error",
			"Unrecognized option: -Xincgc"
		],
		"25": [
			"error",
			"Unrecognized option: -Xincgc"
		]
	},
	"server": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"client": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"d64": {
		"8": [
			"ok",
			""
		],
		"11": [
			"error",
			"Unrecognized option: -d64"
		],
		"17": [
			"error",
			"Unrecognized option: -d64"
		],
		"21": [
			"error",
			"Unrecognized option: -d64"
		],
		"25": [
			"error",
			"Unrecognized option: -d64"
		]
	},
	"add-opens": {
		"8": [
			"error",
			"Unrecognized option: --add-opens"
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"add-exports": {
		"8": [
			"error",
			"Unrecognized option: --add-exports"
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"illegal-access": {
		"8": [
			"error",
			"Unrecognized option: --illegal-access=permit"
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"warn",
			"OpenJDK 64-Bit Server VM warning: Ignoring option --illegal-access=permit; support was removed in 17.0"
		],
		"21": [
			"warn",
			"OpenJDK 64-Bit Server VM warning: Ignoring option --illegal-access=permit; support was removed in 17.0"
		],
		"25": [
			"warn",
			"OpenJDK 64-Bit Server VM warning: Ignoring option --illegal-access=permit; support was removed in 17.0"
		]
	},
	"XX:EnableDynamicAgentLoading": {
		"8": [
			"error",
			"Unrecognized VM option 'EnableDynamicAgentLoading'"
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"D:java.security.egd": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"D:file.encoding": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"D:user.timezone": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	},
	"D:java.net.preferIPv4Stack": {
		"8": [
			"ok",
			""
		],
		"11": [
			"ok",
			""
		],
		"17": [
			"ok",
			""
		],
		"21": [
			"ok",
			""
		],
		"25": [
			"ok",
			""
		]
	}
};
// [최대 힙, GC 자리 바이트] — CPU 2개, Temurin x86-64
export const GC_NATIVE: Record<number, Record<string, [string, number][]>> = {"8":{"Serial":[["512m",1760256],["1g",3509248],["2g",7003136],["4g",13995008]],"Parallel":[["512m",23169024],["1g",42784768],["2g",82012160],["4g",160471040]],"G1":[["512m",59445248],["1g",81113088],["2g",124448768],["4g",208848896]]},"11":{"Serial":[["512m",1775978],["1g",3524970],["2g",7018858],["4g",14010730]],"Parallel":[["512m",29477365],["1g",49093109],["2g",88320501],["4g",166779381]],"G1":[["512m",59453607],["1g",81147655],["2g",124732359],["4g",208823167]],"Shenandoah":[["512m",18264312],["1g",35033336],["2g",68583672],["4g",135704824]]},"17":{"Serial":[["512m",1759250],["1g",3508242],["2g",7002130],["4g",13994002]],"Parallel":[["512m",29467774],["1g",49083518],["2g",88310910],["4g",166769790]],"G1":[["512m",59229250],["1g",80638626],["2g",123457378],["4g",207413162]],"Shenandoah":[["512m",35036975],["1g",68583215],["2g",135687983],["4g",269917999]]},"21":{"Serial":[["512m",1759226],["1g",3508218],["2g",7002106],["4g",13993978]],"Parallel":[["512m",26185766],["1g",45801510],["2g",85028902],["4g",163487782]],"G1":[["512m",49995858],["1g",62179602],["2g",86547090],["4g",128556738]],"Shenandoah":[["512m",35041239],["1g",68587479],["2g",135692247],["4g",269922263]]},"25":{"Serial":[["512m",1753542],["1g",3502534],["2g",6996422],["4g",13988294]],"Parallel":[["512m",16485246],["1g",26663806],["2g",47016830],["4g",87726974]],"G1":[["512m",48682450],["1g",59535506],["2g",81241618],["4g",123251266]],"Shenandoah":[["512m",35455599],["1g",69001839],["2g",136106607],["4g",270336623]]}};

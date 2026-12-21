package h

import java.io.File
import kotlinx.serialization.KSerializer
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.serializer

// 예제마다 만든 Root 로 JSON 을 읽고 다시 써서 /out/<읽은 방법>/<예제>.json 에 (실패하면 "ERROR …")
// 모르는 키는 실패로 (Jackson 2 기본, Jackson 3·kotlinx 는 켬)
fun main(args: Array<String>) {
    val (samplesDir, outDir) = args
    val samples = File(samplesDir, "../samples.txt").readLines().filter { it.isNotBlank() }
    val j2 = com.fasterxml.jackson.databind.ObjectMapper()
        .registerModule(com.fasterxml.jackson.module.kotlin.KotlinModule.Builder().build())
        .registerModule(com.fasterxml.jackson.datatype.jsr310.JavaTimeModule())
        .disable(com.fasterxml.jackson.databind.SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)
        .disable(com.fasterxml.jackson.databind.SerializationFeature.FAIL_ON_EMPTY_BEANS)
        .enable(com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_NULL_FOR_PRIMITIVES)
    val j3 = tools.jackson.databind.json.JsonMapper.builder()
        .addModule(tools.jackson.module.kotlin.KotlinModule.Builder().build())
        .enable(tools.jackson.databind.DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
        .disable(tools.jackson.databind.SerializationFeature.FAIL_ON_EMPTY_BEANS)
        .build()
    val kx = Json { explicitNulls = true }
    for (s in samples) {
        val text = File(samplesDir, s.replace('_', '-') + ".json").let { if (it.exists()) it else File(samplesDir, "$s.json") }.readText()
        val arr = text.trimStart().startsWith("[")
        fun out(runner: String, f: () -> String) {
            val r = try { f() } catch (e: Throwable) { "ERROR " + (e::class.simpleName + ": " + (e.message ?: "")).lines().first() }
            File(outDir, runner).mkdirs()
            File(outDir, "$runner/$s.json").writeText(r)
        }
        for (v in listOf("kj", "jj")) {
            val cls = Class.forName("s.$v.$s.Root")
            out("$v-jackson2") {
                val t = if (arr) j2.typeFactory.constructCollectionType(List::class.java, cls) else j2.typeFactory.constructType(cls)
                j2.writeValueAsString(j2.readValue<Any>(text, t))
            }
            out("$v-jackson3") {
                val t = if (arr) j3.typeFactory.constructCollectionType(List::class.java, cls) else j3.typeFactory.constructType(cls)
                j3.writeValueAsString(j3.readValue<Any>(text, t))
            }
        }
        out("kx") {
            @Suppress("UNCHECKED_CAST")
            val one = serializer(Class.forName("s.kx.$s.Root")) as KSerializer<Any>
            if (arr) kx.encodeToString(ListSerializer(one), kx.decodeFromString(ListSerializer(one), text))
            else kx.encodeToString(one, kx.decodeFromString(one, text))
        }
    }
}

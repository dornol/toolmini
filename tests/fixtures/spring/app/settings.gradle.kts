pluginManagement {
    plugins { id("org.springframework.boot") version (providers.gradleProperty("bootVersion").getOrElse("3.5.16")) }
}
rootProject.name = "demo"

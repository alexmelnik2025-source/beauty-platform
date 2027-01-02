CREATE TABLE "empty_search_day" (
    "day" DATE NOT NULL,
    "city" VARCHAR(80) NOT NULL,
    "service" VARCHAR(30) NOT NULL,
    "count" INTEGER NOT NULL,
    CONSTRAINT "empty_search_day_pkey" PRIMARY KEY ("day", "city", "service")
);
